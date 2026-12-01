# Bring Lightroom presets, curves and LUTs into rullino

Goal: take what people already have, Lightroom / Camera Raw presets (`.xmp`), Photoshop curves (`.acv`) and `.3dl` / `.cube` LUTs, and turn it into edits you can render in the browser, in Node and from the command line, and into `.cube` files for video apps.

Adobe's rendering is not public, so a preset is **approximated**, never reproduced: every setting that was converted is reported as mapped (the numbers mean the same), approximated (the same idea, scaled by hand) or dropped (nothing in rullino does it yet). Nothing is guessed silently.

## 1. A preset in the browser, no code

[rullino tools → Lightroom preset to look and LUT](https://stefanomasneri.com/rullino/tools/lightroom/): drop one or more `.xmp` files, optionally a photo to preview the first one on, and download an edit document, a `.cube` of the preset's colour part and a report per preset. Nothing is uploaded.

## 2. A preset in code

```ts
import { applyEdit, type LinearImage } from '@rullino/core';
import { filters } from '@rullino/filters';
import { importLightroomPreset } from '@rullino/presets';

export async function withPreset(xmp: string, image: LinearImage): Promise<LinearImage> {
  const { edit, report } = importLightroomPreset(xmp);
  for (const item of report) if (item.status !== 'mapped') console.warn(`${item.status}: ${item.setting} ${item.note ?? ''}`);
  return applyEdit(image, edit, { filters });
}
```

`importLightroomPreset` returns the preset's `name`, the `steps` (ordinary rullino chain steps: you can edit them), the `edit` document made from them and the `report`. What it reads:

| Lightroom | rullino |
|---|---|
| Exposure, Contrast, Highlights, Shadows, Whites, Blacks | `exposure`, `contrast`, `shadowsHighlights`, `levels`, `blackPoint` |
| Temperature (relative), Tint | `whiteBalance` (an absolute temperature in Kelvin needs the photo's own white balance and is dropped) |
| Vibrance, Saturation, Clarity (positive) | `vibrance`, `saturation`, `unsharpMask` (a broad one stands in for clarity) |
| Tone curve (RGB and per channel) | `curves`, the points as they are |
| HSL / Colour mixer (eight bands) | `colorMixer` |
| Split toning, colour grading wheels (shadows, midtones, highlights) | `colorGrading` |
| Vignette (after crop), Grain | `vignette`, `grain` |
| Black and white | `grayscale` |
| Texture, Dehaze, noise reduction, lens corrections, local adjustments (masks), embedded profiles and LUTs | dropped, and listed |

## 3. From the command line

```sh
npx rullino import preset.xmp curves.acv -o looks/      # looks/preset.json, looks/curves.json, and the report on screen
npx rullino lut grade.3dl -o cubes/                      # cubes/grade.cube
npx rullino render --edit looks/preset.json photos/ -o out/
```

`import` never overwrites a file and goes on to the next one after a bad file (exit code 1 at the end). The report lists everything that was approximated or dropped.

## 4. `.acv` curves and `.3dl` LUTs in code

```ts
import { parse3dl, serializeChain, type Lut } from '@rullino/core';
import { curves, parseAcv } from '@rullino/filters';

// A Photoshop curves file becomes the parameters of the `curves` filter (the pairs in the file are (output, input)).
export function curvesEdit(acv: Uint8Array) {
  return serializeChain([{ filter: curves, params: parseAcv(acv) }]);
}

// An Autodesk / Lustre / Nuke .3dl: input positions optional, red slowest, 10 / 12 / 16 bits or floats.
export const lutFrom3dl = (text: string): Lut => parse3dl(text);
```

`parse3dl` takes the bit depth from the last input position (1023, 4095, 65535), a Lustre `Mesh` line, or the largest value; `parseAcv` ignores a fifth (CMYK) curve and leaves missing curves as the identity. Both refuse malformed files with a message that starts `.3dl:` or `.acv:`. `formatCube` from `@rullino/core` writes any LUT as a `.cube`.
