// The CPU backend's Web Worker: renders edit documents with the built-in filters' fast paths, and,
// with `threads` above 1, hands the bands of the chain to a pool of band workers (threads.ts).
// Images opened with `renderer.open` stay here, so their renders only receive the document.
import { applyEdit } from '@rullino/core';
import { applyEditPixels, chainDocument, openEdit, tableResolvers, type OpenEdit, type RenderParts } from '@rullino/core/internal';
import { filters } from '@rullino/filters';
import type { RenderRequest, RenderResponse, WorkerRequest } from './protocol';
import { createThreadedExecutor, type ThreadedExecutor } from './threads';

// Typed by hand: the DOM and WebWorker libraries cannot be loaded together.
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: RenderResponse, transfer?: Transferable[]): void;
};

// Made on the first request: `threads` and `pool` are the same for every request of a renderer.
let executor: ThreadedExecutor | undefined;
const images = new Map<number, OpenEdit>();

scope.onmessage = ({ data }) => {
  if (data.type === 'open') images.set(data.open, openEdit(data.image, { filters, scale: data.scale }));
  else if (data.type === 'close') {
    images.get(data.open)?.close();
    images.delete(data.open);
  } else void render(data);
};

async function render({ id, image, edit, tables, scale, pixels, threads, pool }: RenderRequest): Promise<void> {
  try {
    if (threads > 1 && typeof Worker !== 'undefined') executor ??= createThreadedExecutor(threads, pool);
    let bands = 0;
    let bandedMs = 0;
    let inlineMs = 0;
    const parts: RenderParts = {
      ...tableResolvers(tables),
      ...(executor && {
        cpu: async (steps, framed, c) => {
          // The band workers parse the steps again: those given here, which may be part of the node's.
          const doc = chainDocument(edit, c.node);
          const given = doc.steps.filter((s) => s.enabled !== false).slice(c.from, c.from + steps.length);
          const done = await executor!.run({ ...doc, steps: given }, tables, steps, framed, c.scale);
          bands += done.bands;
          bandedMs += done.bandedMs;
          inlineMs += done.inlineMs;
          return done.image;
        },
      }),
    };
    const open = typeof image === 'number' ? images.get(image)! : undefined;
    const out = await (open ? open[pixels ? 'pixels' : 'apply'](edit, parts) : (pixels ? applyEditPixels : applyEdit)(image as Exclude<typeof image, number>, edit, { filters, scale, ...parts }));
    scope.postMessage({ id, image: out, bands, bandedMs, inlineMs }, [out.data.buffer]);
  } catch (e) {
    scope.postMessage({ id, error: e instanceof Error ? e.message : String(e) });
  }
}
