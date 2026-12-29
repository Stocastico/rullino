// The selection tools of a brush mask that read the picture: the wand and edge refinement. Pure;
// `image` is the original as framed, at the raster's size.
import { magicWand, refineMask, type LinearImage, type RasterMask, type Vec2 } from '@rullino/core';

/** What a press on the picture does to a brush mask. */
export type MaskTool = 'paint' | 'erase' | 'rect' | 'ellipse' | 'lasso' | 'wand' | 'object';

export interface WandSettings {
  /** Largest OKLab distance from the colour clicked. */
  readonly tolerance: number;
  readonly contiguous: boolean;
}

/** The mask with the region alike to the one at `uv` added, or removed. */
export function wandMask(mask: RasterMask, image: LinearImage, uv: Vec2, wand: WandSettings, subtract: boolean): RasterMask {
  return { ...mask, raster: magicWand(image, uv, { tolerance: wand.tolerance, contiguous: wand.contiguous, softness: 0.25, into: mask.raster, subtract }) };
}

/** The mask with its edges moved to the edges of the picture nearby. */
export const refineEdges = (mask: RasterMask, image: LinearImage): RasterMask => ({ ...mask, raster: refineMask(mask.raster, image, { radius: 0.008, epsilon: 1e-3 }) });
