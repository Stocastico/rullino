# A photo editor that removes objects

`<rullino-editor>` with three models of `@rullino/ml`, all running in the browser: click an object to select it (SlimSAM), remove it (MI-GAN), blur by distance (Depth Anything V2). About 130 lines in `main.js`. Needs `@rullino/editor` 0.12 or later.

[Open in StackBlitz](https://stackblitz.com/github/Stocastico/rullino/tree/main/examples/editor-with-models?file=main.js)

```sh
npm install
npm run dev
```

**Try it**: add *Remove object* from the effects menu, open *Mask*, choose the *Object* tool, click the two plates and the pole of the road sign, then *Fill the area*. Or add *Lens blur*, press *Estimate the depth*, then *Pick the focus on the picture*.

- The element carries no model. The page gives it a function for each job: `selectObject`, `fillArea`, `estimateDepth`; an effect that needs one is in the menu only then. Set them after `defineRullinoEditor()`.
- Models are downloaded at first use (14, 28 and 27 MB), then come from the browser's cache. They run on ONNX Runtime's WASM build: a few seconds a time, and the page may stutter meanwhile. On a real GPU, SlimSAM and MI-GAN can use its WebGPU build (see [`@rullino/ml`](../../packages/ml/README.md)).
- **Saving**: a document only names its fills and depth maps (`fill:3f9a1c2e`). *Save the edit* stores their pixels next to it, in IndexedDB, and *Open the saved edit* gives them back with `addImage` before the document. A server that renders the document needs them too (`resolveImage`).
- Removal suits small objects on a simple background. A fill and a depth map belong to the picture as it was framed: crop first, or compute them again.

`vite.config.js` keeps three packages out of Vite's dependency pre-bundling, so the worker and WASM files next to them are found in development.

CI runs this page with the real models (`pnpm test:e2e:ml`).
