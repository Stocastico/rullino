import {
  applyEdit,
  createGpuContext,
  createImage,
  makeGainMap,
  manageSource,
  outputProfile,
  parseEdit,
  reconstructHdr,
  sdrFromHdr,
  WebGpuUnavailableError,
  type Filter,
  type GpuContext,
  type GpuError,
  type LinearImage,
  type Lut,
  type Rgba8Image,
} from '@rullino/core';
import { applyEditPixels, encodeSamples, exportSamples, openEdit, recordTables, setPoolLimit, type RefTables } from '@rullino/core/internal';
import { filters as allFilters } from '@rullino/filters';
import { resolveLookLut } from '@rullino/presets';
import type { PoolOptions, RenderResponse, WorkerRequest } from './protocol';
import { resolveThreads } from './threads';

export type { PoolOptions };

export interface RendererOptions {
  /**
   * 'auto' (default): WebGPU if the browser has a usable adapter, else the CPU (see `reason`).
   * 'gpu': WebGPU or a `WebGpuUnavailableError`. 'cpu': the CPU.
   */
  readonly backend?: 'auto' | 'gpu' | 'cpu';
  /**
   * Bytes of GPU memory a render may use (roughly: the working textures it holds). Larger images are
   * rendered in tiles that fit it, with the same result bit for bit; the texture pool keeps at most
   * half of it in idle textures. Without it only images larger than the GPU's largest texture are
   * tiled. Ignored on the CPU.
   */
  readonly memoryBudget?: number | undefined;
  /** A WebGPU entry point to use instead of `navigator.gpu`. */
  readonly gpu?: GPU | undefined;
  /** GPU errors (shaders that do not compile, validation, out of memory). Default: console.error. */
  readonly onError?: ((error: GpuError) => void) | undefined;
  /**
   * Called with a message when `render()` could not use something in a file, e.g. an embedded colour
   * profile it does not support (the colours are then read as sRGB). Default: nothing.
   */
  readonly onWarning?: ((message: string) => void) | undefined;
  /**
   * The filters documents may use. Default: every filter of `@rullino/filters`. Functions cannot
   * be sent to a worker, so with custom filters the CPU backend runs on the main thread.
   */
  readonly filters?: readonly Filter<any>[] | undefined;
  /** Resolves LUT names in documents. Default: the looks of `@rullino/presets` (`look:<id>`). */
  readonly resolveLut?: ((ref: string) => Lut | undefined) | undefined;
  /**
   * Resolves image names in documents (the fill of `patch`, the depth map of `lensBlur`). Return the
   * same object for the same name, and do not change its pixels. Default: no image is known.
   */
  readonly resolveImage?: ((ref: string) => LinearImage | undefined) | undefined;
  /** Run the CPU backend in a Web Worker (default), so rendering never blocks the page. */
  readonly worker?: boolean | undefined;
  /**
   * CPU threads for the CPU backend: the image is cut into horizontal bands that a pool of workers
   * renders at once, with the same result as one thread bit for bit. A number (at least 1), or
   * `'auto'` for the cores (at most 8). Default: 4 on a machine with 4 cores or more, else 1; `1` renders in the worker alone. Only images of about 2 MP and more start the
   * pool, and steps that need the whole image (equalize, clahe, otsu) run alone. Needs the worker
   * (the default); ignored with custom `filters` or `worker: false`.
   */
  readonly threads?: number | 'auto' | undefined;
  /** Advanced options of the band workers: where their script is, when they start. */
  readonly pool?: PoolOptions | undefined;
}

export interface Renderer {
  readonly backend: 'gpu' | 'cpu';
  /** Why 'auto' chose the CPU. */
  readonly reason?: string;
  /** The GPU context, when the backend is 'gpu'. */
  readonly gpu?: GpuContext;
  /**
   * Renders an edit document on a linear image (see `applyEdit` in `@rullino/core`). `scale` is the
   * image's size relative to the original the edit was made on, e.g. 0.25 for a quick preview.
   */
  apply(image: LinearImage | Rgba8Image, edit: unknown, options?: { readonly scale?: number }): Promise<LinearImage>;
  /**
   * Renders an edit document on 8-bit pixels (`ImageData`) or an image file (a `Blob`), and encodes
   * the result as the document's `output` says (PNG by default). PNG, JPEG and TIFF files are decoded
   * by `@rullino/codecs`: the same pixels in every browser, 16 bits kept, EXIF orientation applied and
   * an embedded colour profile (Display P3, Adobe RGB…) converted; other formats by the browser.
   */
  render(input: ImageData | Blob, edit: unknown): Promise<Blob>;
  /**
   * Like {@link apply}, but answers with 8-bit sRGB pixels ready for a canvas, encoded where the
   * render ran (on the GPU, or in the worker): the fast path for interactive previews.
   */
  pixels(image: LinearImage | Rgba8Image, edit: unknown, options?: { readonly scale?: number }): Promise<ImageData>;
  /**
   * Keeps an image open to render on it again and again, as an editor does while a slider moves: the
   * image is uploaded (or sent to the worker) once, and a render starts from the first step that
   * changed. The results are those of {@link apply} and {@link pixels}. It holds memory until
   * `close()`; do not change the image's pixels before that. For one render, `pixels` is enough.
   */
  open(image: LinearImage | Rgba8Image, options?: { readonly scale?: number }): OpenImage;
  /** Releases the GPU device and stops the worker. Pending renders are rejected, open images closed. */
  destroy(): void;
}

/** An image kept open by {@link Renderer.open}. Its renders run one at a time, in the order asked. */
export interface OpenImage {
  /** {@link Renderer.apply} on this image, at the scale it was opened with. */
  apply(edit: unknown): Promise<LinearImage>;
  /** {@link Renderer.pixels} on this image, at the scale it was opened with. */
  pixels(edit: unknown): Promise<ImageData>;
  /** Frees what is kept, once the renders already asked are done. */
  close(): void;
}

/** The CPU backend in a Web Worker: one worker, requests matched to responses by id. */
function workerBackend(threads: number, pool: PoolOptions | undefined) {
  let worker: Worker | undefined;
  // The callback stays here: functions cannot be posted to a worker.
  const { onRender: _, workerUrl, ...rest } = pool ?? {};
  const workerPool: PoolOptions = { ...rest, ...(workerUrl !== undefined && { workerUrl: String(workerUrl) }) }; // a URL object cannot be posted
  let nextId = 0;
  const pending = new Map<number, { resolve: (image: LinearImage | Rgba8Image) => void; reject: (error: Error) => void }>();
  const failAll = (error: Error) => {
    for (const p of pending.values()) p.reject(error);
    pending.clear();
  };
  const start = () => {
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }: MessageEvent<RenderResponse>) => {
      const p = pending.get(data.id);
      pending.delete(data.id);
      if ('error' in data) p?.reject(new Error(data.error));
      else {
        pool?.onRender?.({ bands: data.bands, bandedMs: data.bandedMs, inlineMs: data.inlineMs });
        p?.resolve(data.image);
      }
    };
    w.onerror = (event) => failAll(new Error(`rullino's CPU worker failed: ${event.message}`));
    return w;
  };
  const post = (request: WorkerRequest, transfer: Transferable[] = []) => (worker ??= start()).postMessage(request, transfer);
  // A copy, transferred: the caller keeps its image. 8-bit pixels are a quarter of a linear image.
  const copy = (image: LinearImage | Rgba8Image) => ({ width: image.width, height: image.height, data: image.data.slice() }) as LinearImage | Rgba8Image;
  return {
    /** `image`: the pixels, or the number of an open image. */
    run(image: LinearImage | Rgba8Image | number, edit: unknown, tables: RefTables, scale: number | undefined, pixels: boolean): Promise<LinearImage | Rgba8Image> {
      const id = nextId++;
      const sent = typeof image === 'number' ? image : copy(image);
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        post({ type: 'render', id, image: sent, edit, tables, scale, pixels, threads, pool: workerPool }, typeof sent === 'number' ? [] : [sent.data.buffer]);
      });
    },
    open(image: LinearImage | Rgba8Image, scale: number | undefined): number {
      const open = nextId++;
      const sent = copy(image);
      post({ type: 'open', open, image: sent, scale }, [sent.data.buffer]);
      return open;
    },
    close(open: number) {
      if (worker) post({ type: 'close', open });
    },
    terminate() {
      worker?.terminate();
      worker = undefined;
      failAll(new Error('the renderer was destroyed'));
    },
  };
}

/** Decodes an image file to 8-bit straight RGBA through the browser's decoders. */
async function decodeFile(file: Blob): Promise<ImageData> {
  const bitmap = await createImageBitmap(file, { premultiplyAlpha: 'none', colorSpaceConversion: 'default' });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const g = canvas.getContext('2d')!;
  g.drawImage(bitmap, 0, 0);
  bitmap.close();
  return g.getImageData(0, 0, canvas.width, canvas.height);
}

/** What `render()` made of the source file's colours (RFC #181). */
interface Source {
  readonly image: ImageData | LinearImage;
  /** The source had a profile wider than sRGB. */
  readonly wide: boolean;
  /** Its pixels were converted from a profile: the source's own profile must not be copied. */
  readonly converted: boolean;
}

/** A file as pixels: PNG, JPEG and TIFF through `@rullino/codecs` (a file it refuses falls back to the browser), the rest through the browser. */
async function loadSource(file: Blob, bytes: Uint8Array, warn: ((message: string) => void) | undefined, hdr: boolean): Promise<Source> {
  const codecs = await import('@rullino/codecs'); // loaded only here: pages that never render a file do not pay for it
  const format = codecs.detectFormat(bytes);
  if (hdr && format === 'jpeg') {
    // An Ultra HDR file starts from its HDR rendition (the SDR picture and its gain map): both turned upright like the file.
    const uhdr = codecs.readUltraHdr(bytes);
    if (uhdr) {
      const orientation = codecs.exifOrientation((await codecs.readMetadata(uhdr.primary).catch(() => ({}) as { exif?: Uint8Array })).exif);
      const sdr = codecs.orient(await codecs.decodeJpeg(uhdr.primary), orientation);
      const gain = codecs.orient(await codecs.decodeJpeg(uhdr.gainMap), orientation);
      if (sdr.bitDepth !== 8 || gain.bitDepth !== 8) throw new Error('an Ultra HDR file needs 8-bit JPEGs');
      const m = reconstructHdr(sdr, gain, uhdr.metadata);
      if (m.warning) warn?.(m.warning);
      return m;
    }
  }
  if (format === 'png' || format === 'jpeg' || format === 'tiff' || format === 'hdr' || format === 'exr') {
    try {
      const m = manageSource(await codecs.decodeOriented(bytes));
      if (m.warning) warn?.(m.warning);
      return { image: 'width' in m.image && m.image.data instanceof Uint8ClampedArray ? new ImageData(m.image.data as Uint8ClampedArray<ArrayBuffer>, m.image.width, m.image.height) : (m.image as LinearImage), wide: m.wide, converted: m.converted };
    } catch (e) {
      if (!(e instanceof codecs.CodecError)) throw e;
    }
  }
  return { image: await decodeFile(file), wide: false, converted: false };
}

export async function createRenderer(options: RendererOptions = {}): Promise<Renderer> {
  const backend = options.backend ?? 'auto';
  const filters = options.filters ?? allFilters;
  const parse = { filters, resolveLut: options.resolveLut ?? resolveLookLut, ...(options.resolveImage && { resolveImage: options.resolveImage }) };
  const threads = resolveThreads(options.threads);
  let ctx: GpuContext | undefined;
  let reason: string | undefined;
  if (backend !== 'cpu') {
    try {
      ctx = await createGpuContext({ gpu: options.gpu, onError: options.onError });
    } catch (e) {
      if (backend === 'gpu') throw e instanceof WebGpuUnavailableError ? e : new WebGpuUnavailableError(`WebGPU could not start: ${(e as Error).message}`);
      reason = (e as Error).message;
    }
  }
  if (ctx && options.memoryBudget !== undefined) setPoolLimit(ctx, options.memoryBudget / 2);
  const worker = !ctx && options.worker !== false && !options.filters ? workerBackend(threads, options.pool) : undefined;

  let destroyed = false;
  const check = () => {
    if (destroyed) throw new Error('the renderer was destroyed');
  };
  const common = { ...parse, gpu: ctx, memoryBudget: options.memoryBudget };
  // Parsed here first: a bad document fails with its own message, and the LUTs and images it
  // names are resolved on this thread (the resolvers are functions, which cannot go to the worker).
  const inWorker = (image: LinearImage | Rgba8Image | number, edit: unknown, scale: number | undefined, pixels: boolean) => {
    const { options, tables } = recordTables(parse);
    parseEdit(edit, options);
    return worker!.run(image, edit, tables, scale, pixels);
  };
  const run = async (image: LinearImage | Rgba8Image, edit: unknown, scale: number | undefined, pixels: boolean): Promise<LinearImage | Rgba8Image> => {
    check();
    return worker ? inWorker(image, edit, scale, pixels) : (pixels ? applyEditPixels : applyEdit)(image, edit, { ...common, scale });
  };
  const toLinear = (out: LinearImage | Rgba8Image) => createImage(out.width, out.height, out.data as Float32Array);
  const toImageData = (out: LinearImage | Rgba8Image) => new ImageData(new Uint8ClampedArray(out.data.buffer as ArrayBuffer, out.data.byteOffset, out.data.length), out.width, out.height);
  const apply = async (image: LinearImage | Rgba8Image, edit: unknown, o: { readonly scale?: number } = {}): Promise<LinearImage> => toLinear(await run(image, edit, o.scale, false));

  return {
    backend: ctx ? 'gpu' : 'cpu',
    ...(reason !== undefined ? { reason } : {}),
    ...(ctx ? { gpu: ctx } : {}),
    apply,
    async pixels(image, edit, o = {}) {
      return toImageData(await run(image, edit, o.scale, true));
    },
    open(image, o = {}) {
      check();
      const kept = worker ? worker.open(image, o.scale) : openEdit(image, { ...common, scale: o.scale });
      let closed = false;
      const render = async (edit: unknown, pixels: boolean) => {
        check();
        if (closed) throw new Error('the image was closed');
        return typeof kept === 'number' ? inWorker(kept, edit, undefined, pixels) : kept[pixels ? 'pixels' : 'apply'](edit);
      };
      return {
        apply: async (edit) => toLinear(await render(edit, false)),
        pixels: async (edit) => toImageData(await render(edit, true)),
        close() {
          if (closed) return;
          closed = true;
          if (typeof kept === 'number') worker!.close(kept);
          else kept.close();
        },
      };
    },
    async render(input, edit) {
      const { output } = parseEdit(edit, parse);
      const bytes = input instanceof Blob ? new Uint8Array(await input.arrayBuffer()) : undefined;
      const source: Source = bytes ? await loadSource(input as Blob, bytes, options.onWarning, output.hdr === 'gain-map') : { image: input as ImageData, wide: false, converted: false };
      const out = await apply(source.image, edit); // decoded where it renders: on the GPU, or in the worker
      // The output colour space (RFC #181) and what to do with colours it cannot hold: sRGB documents on sRGB photos clip, as they always did.
      const space = output.colorSpace ?? 'srgb';
      const settings = { ...output, colorSpace: space, gamut: output.gamut ?? (space !== 'srgb' || source.wide ? ('map' as const) : ('clip' as const)) };
      // The profile that describes the samples: the output space's, or none when sRGB comes from a converted source; else the source's own.
      const icc = space !== 'srgb' ? outputProfile(space) : source.converted ? null : undefined;
      // Ultra HDR (#182): the result is HDR light; the SDR picture rolls the highlights off, the gain map brings them back.
      const sdr = output.hdr === 'gain-map' ? sdrFromHdr(out) : undefined;
      const gain = sdr ? makeGainMap(sdr, out) : undefined;
      const blob = await encodeSamples(exportSamples(sdr ?? out, settings), out.width, out.height, settings);
      // The source file's metadata, as output.metadata says, and the document itself (#180).
      const embed = output.embedEdit !== false;
      if (!bytes && !embed && icc === undefined && !gain) return blob;
      const codecs = await import('@rullino/codecs');
      const carried = await codecs.carryMetadata(bytes, new Uint8Array(await blob.arrayBuffer()), { metadata: output.metadata ?? 'keep', width: out.width, height: out.height, ...(embed ? { edit: JSON.stringify(edit) } : {}), ...(icc !== undefined ? { icc } : {}) });
      if (!gain) return new Blob([carried as Uint8Array<ArrayBuffer>], { type: blob.type });
      const { map, metadata } = gain;
      const rgba = new Uint8Array(map.width * map.height * 4).fill(255);
      for (let i = 0; i < map.width * map.height; i++) for (let c = 0; c < 3; c++) rgba[i * 4 + c] = map.data[i * map.channels + (map.channels === 1 ? 0 : c)]!;
      const gainJpeg = codecs.encodeJpeg({ width: map.width, height: map.height, data: rgba }, { quality: 0.9, ...(map.channels === 1 ? { grey: true } : { subsampling: '4:4:4' as const }) });
      return new Blob([codecs.writeUltraHdr({ primary: carried, gainMap: gainJpeg, metadata }) as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' });
    },
    destroy() {
      destroyed = true;
      ctx?.device.destroy();
      worker?.terminate();
    },
  };
}
