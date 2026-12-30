// Vite's dev server must not pre-bundle these: they load files that sit next to them (the CPU
// worker of @rullino/web, the WASM of ONNX Runtime).
export default { optimizeDeps: { exclude: ['@rullino/editor', '@rullino/web', 'onnxruntime-web'] } };
