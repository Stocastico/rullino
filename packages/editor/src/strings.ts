/** The texts of one filter; what is missing is shown as the filter's own schema says (English). */
export interface FilterStrings {
  readonly label?: string;
  readonly params?: Readonly<Record<string, { readonly label?: string; readonly description?: string; readonly options?: Readonly<Record<string, string>> }>>;
  /** The names of the groups params are folded in, by their English name. */
  readonly groups?: Readonly<Record<string, string>>;
}

/** Every text of the interface. Those of the filters are in `filters`, by filter id, and come from the filters' schemas without it. */
export interface EditorStrings {
  addEffect: string;
  export: string;
  remove: string;
  moveUp: string;
  moveDown: string;
  enabled: string;
  noEffects: string;
  rendering: string;
  ready: string;
  failed: string;
  preview: string;
  undo: string;
  redo: string;
  compare: string;
  split: string;
  splitLine: string;
  zoomIn: string;
  zoomOut: string;
  zoomFit: string;
  histogram: string;
  noLook: string;
  curvePoint: string;
  row: string;
  column: string;
  geometry: string;
  rotateLeft: string;
  rotateRight: string;
  flipHorizontal: string;
  flipVertical: string;
  straighten: string;
  crop: string;
  cropTopLeft: string;
  cropTopRight: string;
  cropBottomRight: string;
  cropBottomLeft: string;
  cropFrame: string;
  perspective: string;
  perspectiveTopLeft: string;
  perspectiveTopRight: string;
  perspectiveBottomRight: string;
  perspectiveBottomLeft: string;
  aspect: string;
  aspectFree: string;
  aspectOriginal: string;
  resetGeometry: string;
  mask: string;
  maskNone: string;
  maskLinear: string;
  maskRadial: string;
  maskBrush: string;
  maskEdit: string;
  maskInvert: string;
  maskOpacity: string;
  maskFeather: string;
  maskStart: string;
  maskEnd: string;
  maskCenter: string;
  maskWidth: string;
  maskHeight: string;
  brushErase: string;
  brushSize: string;
  brushHardness: string;
  maskClear: string;
  toolPaint: string;
  toolRectangle: string;
  toolEllipse: string;
  toolLasso: string;
  toolWand: string;
  toolObject: string;
  shapeHint: string;
  wandHint: string;
  objectHint: string;
  objectNew: string;
  wandTolerance: string;
  wandContiguous: string;
  maskRefine: string;
  selecting: string;
  filmStrip: string;
  original: string;
  toHere: string;
  editStep: string;
  lutFile: string;
  /** The area steps can share, and how a step's mask menu calls it. */
  selection: string;
  selectionHint: string;
  selectionUse: string;
  selectionEdit: string;
  fill: string;
  fillNothing: string;
  depth: string;
  focusPick: string;
  computing: string;
  lutFailed: string;
  /** The groups of the effects menu, by category id. */
  categories: Readonly<Record<string, string>>;
  filters: Readonly<Record<string, FilterStrings>>;
}

export const DEFAULT_STRINGS: EditorStrings = {
  addEffect: 'Add an effect',
  export: 'Export',
  remove: 'Remove',
  moveUp: 'Move up',
  moveDown: 'Move down',
  enabled: 'Enabled',
  noEffects: 'No effects yet. Add one from the menu.',
  rendering: 'Rendering…',
  ready: 'Ready',
  failed: 'Could not render',
  preview: 'Preview',
  undo: 'Undo',
  redo: 'Redo',
  compare: 'Show the original',
  split: 'Split view',
  splitLine: 'Split: original on the left',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  zoomFit: 'Fit',
  histogram: 'Histogram',
  noLook: 'None',
  curvePoint: 'point',
  row: 'row',
  column: 'column',
  geometry: 'Crop and rotate',
  rotateLeft: 'Rotate left',
  rotateRight: 'Rotate right',
  flipHorizontal: 'Flip horizontally',
  flipVertical: 'Flip vertically',
  straighten: 'Straighten',
  crop: 'Crop on the picture',
  cropTopLeft: 'Crop: top left corner',
  cropTopRight: 'Crop: top right corner',
  cropBottomRight: 'Crop: bottom right corner',
  cropBottomLeft: 'Crop: bottom left corner',
  cropFrame: 'Crop: frame',
  perspective: 'Perspective on the picture',
  perspectiveTopLeft: 'Perspective: top left corner',
  perspectiveTopRight: 'Perspective: top right corner',
  perspectiveBottomRight: 'Perspective: bottom right corner',
  perspectiveBottomLeft: 'Perspective: bottom left corner',
  aspect: 'Proportions',
  aspectFree: 'Free',
  aspectOriginal: 'Original',
  resetGeometry: 'Reset',
  mask: 'Mask',
  maskNone: 'Whole picture',
  maskLinear: 'Linear gradient',
  maskRadial: 'Radial gradient',
  maskBrush: 'Brush',
  maskEdit: 'Edit on the picture',
  maskInvert: 'Invert',
  maskOpacity: 'Opacity',
  maskFeather: 'Feather',
  maskStart: 'Mask: start of the gradient',
  maskEnd: 'Mask: end of the gradient',
  maskCenter: 'Mask: centre',
  maskWidth: 'Mask: width',
  maskHeight: 'Mask: height',
  brushErase: 'Erase',
  brushSize: 'Brush size',
  brushHardness: 'Brush hardness',
  maskClear: 'Clear',
  toolPaint: 'Paint',
  toolRectangle: 'Rectangle',
  toolEllipse: 'Ellipse',
  toolLasso: 'Lasso',
  toolWand: 'Wand',
  toolObject: 'Object',
  shapeHint: 'Drag on the picture to select; with Alt, to take away.',
  wandHint: 'Click a colour to select what looks alike; with Alt, to take it away.',
  objectHint: 'Click an object to select it; with Alt, to leave a part out.',
  objectNew: 'New object',
  wandTolerance: 'Tolerance',
  wandContiguous: 'Connected area only',
  maskRefine: 'Refine edges',
  selecting: 'Selecting…',
  filmStrip: 'Film strip',
  original: 'Original',
  toHere: 'Up to here',
  editStep: 'Edit',
  selection: 'Selection',
  selectionHint: 'Select an area once, then choose "The selection" in the mask menu of each step that should act there.',
  selectionUse: 'The selection',
  selectionEdit: 'Edit the selection',
  fill: 'Fill the area',
  fillNothing: 'Select what to remove first.',
  depth: 'Estimate the depth',
  focusPick: 'Pick the focus on the picture',
  computing: 'Computing…',
  lutFile: 'Load a LUT file (.cube, .3dl, HaldCLUT)',
  lutFailed: 'Could not read',
  categories: { adjust: 'Adjust', look: 'Look', classic: 'Classic', stylize: 'Stylize' },
  filters: {},
};
