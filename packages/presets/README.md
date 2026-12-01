# @rullino/presets

[![npm](https://img.shields.io/npm/v/@rullino/presets.svg)](https://www.npmjs.com/package/@rullino/presets) [![npm downloads](https://img.shields.io/npm/dm/@rullino/presets.svg)](https://www.npmjs.com/package/@rullino/presets) [![types: TypeScript](https://img.shields.io/badge/types-TypeScript-3178c6.svg)](https://www.typescriptlang.org/) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/Stocastico/rullino/blob/main/LICENSE)

[![rullino playground: a photo with a look applied](https://raw.githubusercontent.com/Stocastico/rullino/main/docs/playground.jpg)](https://stefanomasneri.com/rullino/)

**[Try it in the playground](https://stefanomasneri.com/rullino/)**

Photo looks for [rullino](https://github.com/Stocastico/rullino): each look is a recipe of ordinary filters (a colour grade baked once into a 3D LUT, plus vignette and grain), so there are no third-party LUT licences and a look is just a list of chain steps you can edit.

> 0.x: the API may change between minor versions (see the [changelog](https://github.com/Stocastico/rullino/blob/main/CHANGELOG.md)).

Docs: [Getting started](https://github.com/Stocastico/rullino/blob/main/docs/getting-started.md) · [Concepts](https://github.com/Stocastico/rullino/blob/main/docs/concepts.md) · [the edit document](https://github.com/Stocastico/rullino/blob/main/docs/edit-document.md) · [Troubleshooting](https://github.com/Stocastico/rullino/blob/main/docs/troubleshooting.md)

**[API reference](https://stefanomasneri.com/rullino/docs/modules/_rullino_presets.html)** (generated from the sources)

```sh
npm install @rullino/core @rullino/filters @rullino/presets
```

```ts
import { createImage, runChainCpu } from '@rullino/core';
import { lookSteps, looks } from '@rullino/presets';

console.log(looks.map((look) => `${look.id}: ${look.description}`));

const steps = lookSteps(looks[0]!, { intensity: 0.8 }); // 0 = no effect, 1 = as designed
const out = runChainCpu(steps, createImage(16, 16));
console.log(out.width);
```

`lookLut(look)` returns the baked 33³ LUT, and `bakeLut` bakes any chain of pointwise (or per-pixel, like `applyLut`) filters into one; `formatCube` from `@rullino/core` writes it as a `.cube` file. A baked grade clamps HDR values to [0, 1] and differs from the live chain by less than 1/255 on average.

## Looks as edit documents

A look is also an edit document (see `@rullino/core`'s "Edits as JSON"): its LUT travels by name (`look:<id>`), so the document fits in a link and renders anywhere `applyEdit` runs.

```ts
import { applyEdit, type LinearImage } from '@rullino/core';
import { filters } from '@rullino/filters';
import { lookEdit, looks, resolveLookLut } from '@rullino/presets';

export async function withLook(image: LinearImage): Promise<LinearImage> {
  const doc = JSON.parse(JSON.stringify(lookEdit(looks[0]!, { intensity: 0.8 }))); // e.g. stored or sent
  return applyEdit(image, doc, { filters, resolveLut: resolveLookLut });
}
```

Pass `lutRef: lookLutRef` to `serializeChain` to save your own chains that use looks.

## Lightroom presets

`importLightroomPreset(xmpText)` reads a Lightroom / Camera Raw preset (`.xmp`) into chain steps, an edit document and a report that lists each setting as **mapped**, **approximated** or **dropped** (Adobe's rendering is not public, so it is an approximation, and the report says where). See [Lightroom presets, curves and LUTs](https://github.com/Stocastico/rullino/blob/main/docs/guides/lightroom-presets-and-luts.md); `npx rullino import preset.xmp` and the [tools page](https://stefanomasneri.com/rullino/tools/lightroom/) do it without code.

```ts
import { importLightroomPreset } from '@rullino/presets';

export const convert = (xmp: string) => {
  const { name, edit, report } = importLightroomPreset(xmp);
  return { name, edit, dropped: report.filter((item) => item.status === 'dropped').map((item) => item.setting) };
};
```

## License

MIT.
