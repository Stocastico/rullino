// An image kept open between renders of an edit document that changes (a slider being dragged): what
// a render leaves is used by the next. The pixels are those of `applyEdit`, bit for bit.
//   GPU: the uploaded image, the framed one and a Pipeline with its cached stages.
//   CPU: the decoded image, the framed one and ONE intermediate, the input of the first step that
//        changed last time: a linear image is 16 bytes a pixel, too much to keep one per step.
// Only chains that read an input of the document are kept. The input of a deeper chain is another
// node's texture, which the pool may hand out again with other pixels: its identity proves nothing.
import { renderLinear, renderPixels, type ApplyEditOptions, type EditSources, type Held } from './edit';
import { applyGeometryCpu, isIdentityGeometry } from './geometry';
import type { GpuContext } from './gpu/context';
import { applyGeometry } from './gpu/geometry';
import { releaseTexture } from './gpu/pool';
import type { EditGraph } from './graph';
import type { ChainNode } from './graph-gpu';
import type { LinearImage, Rgba8Image } from './image';
import { activeSteps, effectiveParams } from './pipeline/chain';
import { Pipeline, stepKey } from './pipeline/pipeline';

/** The options that may differ between renders of one open image. */
export type RenderParts = Pick<ApplyEditOptions, 'resolveLut' | 'resolveImage' | 'cpu'>;

export interface OpenEdit {
  /**
   * `applyEdit` on the open image. Renders run one at a time, in the order they were asked.
   * `parts` replaces options for this render alone.
   */
  apply(edit: unknown, parts?: RenderParts): Promise<LinearImage>;
  /** `applyEditPixels` on the open image. */
  pixels(edit: unknown, parts?: RenderParts): Promise<Rgba8Image>;
  /** Frees what is kept once the renders already asked are done; later ones are refused. */
  close(): void;
}

/** Keeps `source` open to render documents on it, one after the other. Do not change its pixels until `close()`. */
export function openEdit(source: EditSources, options: ApplyEditOptions): OpenEdit {
  const held = new HeldParts(options.memoryBudget !== undefined);
  let queue: Promise<unknown> = Promise.resolve();
  let closed = false;
  const next = <T>(render: () => Promise<T>): Promise<T> => {
    if (closed) return Promise.reject(new Error('the image was closed'));
    const result = queue.then(render);
    queue = result.catch(() => undefined);
    return result;
  };
  return {
    apply: (edit, parts) => next(() => renderLinear(source, edit, { ...options, ...parts }, held)),
    pixels: (edit, parts) => next(() => renderPixels(source, edit, { ...options, ...parts }, held)),
    close() {
      if (closed) return;
      closed = true;
      void queue.then(() => held.drop());
    },
  };
}

interface GpuChain {
  readonly frame: string;
  readonly framed: GPUTexture | undefined;
  readonly pipeline: Pipeline;
}

interface CpuChain {
  readonly frame: string;
  readonly framed: LinearImage;
  /** The steps of the last render. */
  keys: readonly string[];
  /** The image after the first `keys.length` steps, which were these. */
  kept: { readonly keys: readonly string[]; readonly image: LinearImage } | undefined;
}

/** Large tables: LUTs, images and raster masks. */
type Table = { readonly data: Float32Array };
const isTable = (v: unknown): v is Table => typeof v === 'object' && v !== null && (v as { data?: unknown }).data instanceof Float32Array;

const sameTable = (a: Table, b: Table) =>
  a === b || (a.data.length === b.data.length && JSON.stringify({ ...a, data: 0 }) === JSON.stringify({ ...b, data: 0 }) && a.data.every((v, i) => Object.is(v, b.data[i])));

/** Where a chain's input comes from and how it is framed. */
const frameKey = (node: ChainNode) => `${node.from[0]}|${JSON.stringify(node.geometry)}`;
const isFramed = (node: ChainNode) => node.geometry !== undefined && !isIdentityGeometry(node.geometry);

const startsWith = (keys: readonly string[], prefix: readonly string[]) => prefix.length <= keys.length && prefix.every((k, i) => k === keys[i]);

class HeldParts implements Held {
  readonly #tight: boolean;
  #graph: EditGraph | undefined;
  #tables: Table[] = [];
  // By source, not by input name: documents may give the same image different names.
  readonly #images = new Map<object, LinearImage>();
  readonly #textures = new Map<object, GPUTexture>();
  readonly #cpu = new Map<string, CpuChain>();
  readonly #gpu = new Map<string, GpuChain>();
  #ctx: GpuContext | undefined;

  /** `tight`: there is a memory budget, which counts on the chains of a graph being freed one by one. */
  constructor(tight: boolean) {
    this.#tight = tight;
  }

  intern(graph: EditGraph): EditGraph {
    const used: Table[] = [];
    const swap = <T>(v: T): T => {
      if (!isTable(v)) return v;
      const table = this.#tables.find((t) => sameTable(t, v)) ?? v;
      used.push(table);
      return table as T;
    };
    const mask = <M extends { readonly mask?: ChainNode['steps'][number]['mask'] }>(x: M): M => (x.mask?.kind === 'raster' ? { ...x, mask: { ...x.mask, raster: swap(x.mask.raster) } } : x);
    const nodes = graph.nodes.map((n) => {
      if (n.kind === 'mix') return mask(n);
      if (n.kind !== 'chain') return n;
      return { ...n, steps: n.steps.map((s) => mask({ ...s, ...(s.params && { params: Object.fromEntries(Object.entries(s.params).map(([k, v]) => [k, swap(v)])) }) })) };
    });
    this.#tables = used;
    this.#graph = { ...graph, nodes };
    for (const id of this.#cpu.keys()) if (!nodes.some((n) => n.id === id)) this.#cpu.delete(id);
    for (const id of this.#gpu.keys()) if (!nodes.some((n) => n.id === id)) this.#free(id);
    return this.#graph;
  }

  image(source: object, make: () => LinearImage): LinearImage {
    let image = this.#images.get(source);
    if (!image) this.#images.set(source, (image = make()));
    return image;
  }

  texture(ctx: GpuContext, source: object, make: () => GPUTexture): GPUTexture {
    this.#ctx = ctx;
    let texture = this.#textures.get(source);
    if (!texture) this.#textures.set(source, (texture = make()));
    return texture;
  }

  /** Whether a chain is one to keep: it reads an input. */
  #keeps(node: ChainNode): boolean {
    return this.#graph!.inputs.includes(node.from[0]);
  }

  chainCpu(node: ChainNode, input: Parameters<Held['chainCpu']>[1], run: Parameters<Held['chainCpu']>[2]): Promise<LinearImage> | undefined {
    return this.#keeps(node) ? this.#chainCpu(node, input, run) : undefined;
  }

  async #chainCpu(node: ChainNode, input: Parameters<Held['chainCpu']>[1], run: Parameters<Held['chainCpu']>[2]): Promise<LinearImage> {
    const frame = frameKey(node);
    let chain = this.#cpu.get(node.id);
    if (chain?.frame !== frame) {
      this.#cpu.delete(node.id); // before making the new one: they are large
      chain = { frame, framed: isFramed(node) ? applyGeometryCpu(input.value, node.geometry!) : input.value, keys: [], kept: undefined };
      this.#cpu.set(node.id, chain);
    }
    const steps = activeSteps(node.steps);
    const keys = steps.map((s) => stepKey(s, effectiveParams(s)));
    // The steps the last render had too: the next one probably changes the same step.
    let same = 0;
    while (same < keys.length && keys[same] === chain.keys[same]) same++;
    if (chain.kept && !startsWith(keys, chain.kept.keys)) chain.kept = undefined;
    let at = chain.kept?.keys.length ?? 0;
    let image = chain.kept?.image ?? chain.framed;
    if (same > at) {
      image = await run(steps.slice(at, same), image, at);
      at = same;
      chain.kept = { keys: keys.slice(0, at), image };
    }
    if (at < steps.length) image = await run(steps.slice(at), image, at);
    chain.keys = keys;
    return image;
  }

  chainGpu(ctx: GpuContext, node: ChainNode, input: Parameters<Held['chainGpu']>[2]): ReturnType<Held['chainGpu']> {
    if (!this.#keeps(node) || (this.#tight && this.#graph!.nodes.length > 1)) {
      this.#free(node.id);
      return undefined;
    }
    const frame = frameKey(node);
    let chain = this.#gpu.get(node.id);
    if (chain?.frame !== frame) {
      this.#free(node.id);
      const framed = isFramed(node) ? applyGeometry(ctx, input.value, node.geometry!) : undefined;
      chain = { frame, framed, pipeline: new Pipeline(ctx) };
      chain.pipeline.setSource(framed ?? input.value, { scale: input.scale });
      this.#gpu.set(node.id, chain);
    }
    return { value: chain.pipeline.run(node.steps), scale: input.scale }; // no `free`: it stays here
  }

  has(image: LinearImage): boolean {
    return [...this.#cpu.values()].some((c) => c.framed === image || c.kept?.image === image);
  }

  #free(id: string): void {
    const chain = this.#gpu.get(id);
    if (!chain) return;
    this.#gpu.delete(id);
    chain.pipeline.destroy();
    if (chain.framed) releaseTexture(this.#ctx!, chain.framed);
  }

  drop(): void {
    for (const id of [...this.#gpu.keys()]) this.#free(id);
    for (const t of this.#textures.values()) releaseTexture(this.#ctx!, t);
    this.#textures.clear();
    this.#images.clear();
    this.#cpu.clear();
    this.#tables = [];
  }
}
