// <rullino-editor> with three models: click an object to select it (SlimSAM), remove it (MI-GAN),
// blur by distance (Depth Anything). The element carries none of them: the page gives it a function
// for each. Models are downloaded on first use, then come from the browser's cache.
import { defineRullinoEditor } from '@rullino/editor';
import { createDepthEstimator, createMiganInpainter, createSamSegmenter, DEPTH_ANYTHING_V2_SMALL, fetchModel, growMask, MIGAN, SLIMSAM_77 } from '@rullino/ml';
import * as ort from 'onnxruntime-web/wasm';

defineRullinoEditor(); // first: what is set on the element before does not reach it
const editor = document.querySelector('rullino-editor');
const status = document.querySelector('#status');
const options = { sessionOptions: { executionProviders: ['wasm'] } };

/** The photo in the editor: the saved edit belongs to it. */
let photo = await (await fetch(new URL('./photo.jpg', import.meta.url))).blob();
editor.image = photo;

const download = (name, model) =>
  fetchModel(model, { onProgress: (done, total) => (status.value = total ? `${name}: ${Math.round((done / total) * 100)}%` : `${name}: ${(done / 1e6).toFixed(0)} MB`) });

/** Runs `load` at the first call; a failed load is tried again at the next. */
const once = (load) => {
  let loaded;
  return () =>
    (loaded ??= load()
      .catch((e) => {
        loaded = undefined;
        throw e;
      })
      .finally(() => (status.value = '')));
};

const sam = once(async () => {
  const { encoder, decoder } = SLIMSAM_77.variants.quantized;
  return createSamSegmenter(ort, { encoder: await download('Selection model', encoder), decoder: await download('Selection model', decoder) }, options);
});
const migan = once(async () => createMiganInpainter(ort, await download('Removal model', MIGAN.model), options));
const depth = once(async () => createDepthEstimator(ort, await download('Depth model', DEPTH_ANYTHING_V2_SMALL.model), options));

// The Object tool of brush masks. Encoding the picture is the slow part: once per picture.
const encoded = new WeakMap();
editor.selectObject = async ({ image, base, points }) => {
  const segmenter = await sam();
  if (!encoded.has(image)) encoded.set(image, segmenter.encode(image));
  const { mask } = await segmenter.segment(await encoded.get(image), points, base.width, base.height);
  return { ...base, data: base.data.map((v, i) => Math.max(v, mask.data[i])) }; // added to what was selected before
};

// Remove object. The hole grows a little: an object's soft edge would stay as an outline.
editor.fillArea = async ({ image, hole }) => {
  const grown = growMask(hole, 3);
  return { filled: await (await migan()).inpaint(image, grown), hole: grown };
};

// Lens blur.
editor.estimateDepth = async ({ image }) => (await depth()).estimate(image);

document.querySelector('#photo').addEventListener('change', (e) => {
  if (!e.target.files[0]) return;
  photo = e.target.files[0];
  editor.image = photo;
  editor.document = { version: 2, steps: [] };
});

editor.addEventListener('export', (e) => {
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(e.detail.blob), download: 'edited.png' });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

// A document only names its fills and depth maps ("fill:3f9a1c2e"): their pixels are saved with it.
// IndexedDB stores them as they are; a server would keep them as files.
const store = async (mode, act) => {
  const db = await new Promise((done, fail) => {
    const open = indexedDB.open('rullino-editor-example', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('edits');
    open.onsuccess = () => done(open.result);
    open.onerror = () => fail(open.error);
  });
  try {
    return await new Promise((done, fail) => {
      const transaction = db.transaction('edits', mode);
      const request = act(transaction.objectStore('edits'));
      transaction.oncomplete = () => done(request.result);
      transaction.onerror = transaction.onabort = () => fail(transaction.error);
    });
  } finally {
    db.close();
  }
};

document.querySelector('#save').addEventListener('click', async () => {
  try {
    const edit = editor.document;
    const text = JSON.stringify(edit);
    const images = Object.fromEntries(Object.entries(editor.images).filter(([name]) => text.includes(JSON.stringify(name)))); // not those of undone steps
    await store('readwrite', (s) => s.put({ photo, edit, images }, 'last'));
    status.value = `Saved, with ${Object.keys(images).length} image(s)`;
  } catch (e) {
    status.value = `Could not save: ${e.message}`;
  }
});

document.querySelector('#open').addEventListener('click', async () => {
  try {
    const saved = await store('readonly', (s) => s.get('last'));
    if (!saved) return void (status.value = 'Nothing saved yet');
    for (const [name, image] of Object.entries(saved.images)) if (!(name in editor.images)) editor.addImage(name, image); // before the document that names them
    photo = saved.photo;
    editor.image = photo;
    editor.document = saved.edit;
    status.value = 'Opened';
  } catch (e) {
    status.value = `Could not open: ${e.message}`;
  }
});
