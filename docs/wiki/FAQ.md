# FAQ

**Does my photo get uploaded?** No. Everything runs in your browser or on your machine. ML models are downloaded once from Hugging Face and run locally.

**Do I need WebGPU?** No. Without it the same edit renders on the CPU in a Web Worker: seconds instead of milliseconds at 12 MP ([benchmarks](https://github.com/Stocastico/rullino/blob/main/docs/benchmarks.md)).

**Are browser and server results identical?** Within a published tolerance per filter, not bit for bit: GPUs keep intermediates in float16, and some filters make hard decisions. See the [parity table](https://github.com/Stocastico/rullino/blob/main/docs/parity.md).

**Can I read RAW / HEIC / 16-bit files?** 16-bit PNG and TIFF, float TIFF, OpenEXR and Radiance files are read by `@rullino/codecs` (in `main`, released with 0.9). HEIC, AVIF and JPEG XL are read by the browser or sharp where they support them (`@rullino/codecs` has no decoder of its own for them; it takes one you pass in); RAW comes in 0.11 (see the [[Roadmap]]).

**Layers, text, collages?** Not before 1.0: other tools do them well. 0.13 adds a simple overlay (watermarks, logos on batches).

**Can I use it commercially?** Yes, MIT. Models keep their own (permissive) licences: [THIRD_PARTY_NOTICES.md](https://github.com/Stocastico/rullino/blob/main/THIRD_PARTY_NOTICES.md).

**How do I render from a shell?** `npx rullino render --look <id> photos/ -o out/` (from 0.8 on npm; `rullino looks` lists the looks, `rullino validate edit.json` checks a document without rendering, `rullino import preset.xmp` turns a Lightroom preset or a Photoshop `.acv` into an edit document with a report of what was approximated, `rullino lut grade.3dl` converts a LUT to `.cube`).

**Something renders black or wrong.** [Troubleshooting](https://github.com/Stocastico/rullino/blob/main/docs/troubleshooting.md), then an issue with the browser, GPU and the playground's share link.
