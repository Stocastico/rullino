// The editor's widgets, for the playground (one implementation of each, two pages that use it).
// Unstable: they may change in any release (semver covers only the package root).
export { fitAspect, createCropOverlay, type CropHandle, type CropOverlay } from './crop-overlay';
export { renderCurveEditor, type CurveEditor } from './curve-editor';
export { capture, makeDraggable, makeNudgeable, type DragMove } from './drag';
export { createPerspectiveOverlay, UNIT_QUAD, type PerspectiveHandle, type PerspectiveOverlay, type Quad } from './perspective-overlay';
export { describeLut, readLutFile } from './lut-file';
export { refineEdges, wandMask, type MaskTool, type WandSettings } from './mask-tools';
export { createFilmStrip, type FilmStrip, type FilmStripHandlers, type StripState, type StripTexts } from './film-strip';
export { drawHistogram } from './histogram-view';
export { attachZoom, FIT, MAX_ZOOM, updateHandleScale, ZOOM_STEP, type View, type ZoomController } from './zoom';
export { History, type HistoryOptions } from './history';
export { createMaskOverlay, type MaskHandle, type MaskOverlay, type OverlayTools } from './mask-overlay';
