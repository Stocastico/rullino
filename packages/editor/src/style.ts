// The element's stylesheet. The --_* properties resolve the public --rullino-* ones against a light
// and a dark set of defaults, so a control never mixes the two.
export const STYLE = `
:host {
  color-scheme: light dark;
  --_text: var(--rullino-text, #1b1d24); --_bg: var(--rullino-bg, #fff); --_muted: var(--rullino-muted, #5b6070);
  --_border: var(--rullino-border, #c8ccd6); --_control: var(--rullino-control, #f6f7fa); --_canvas: var(--rullino-canvas, #eee);
  --_accent: var(--rullino-accent, #2b59c3); --_accent-text: var(--rullino-accent-text, #fff); --_radius: var(--rullino-radius, 6px);
  display: block; font: 14px/1.4 var(--rullino-font, system-ui, sans-serif); color: var(--_text); background: var(--_bg);
}
@media (prefers-color-scheme: dark) {
  :host {
    --_text: var(--rullino-text, #e8e9ee); --_bg: var(--rullino-bg, #16181d); --_muted: var(--rullino-muted, #a3a8b8);
    --_border: var(--rullino-border, #3c4050); --_control: var(--rullino-control, #232630); --_canvas: var(--rullino-canvas, #0e0f13);
    --_accent: var(--rullino-accent, #8fb0ff); --_accent-text: var(--rullino-accent-text, #10131c);
  }
}
:host([hidden]) { display: none; }
* { box-sizing: border-box; }
[part~="root"] { display: grid; grid-template-columns: minmax(0, 1fr) minmax(220px, 20rem); gap: var(--rullino-gap, 1rem); align-items: start; }
@media (max-width: 40rem) { [part~="root"] { grid-template-columns: minmax(0, 1fr); } }
[part~="stage"] { position: relative; width: fit-content; max-width: 100%; }
[part~="stage"] { transform-origin: 0 0; touch-action: pan-x pan-y; }
[part~="stage"].zoomed { touch-action: none; }
[part~="stage"].panning, [part~="stage"].panning * { cursor: grab !important; }
[part~="stage"].picking { cursor: crosshair; }
[part~="stage"].pixelated canvas { image-rendering: pixelated; }
[part~="viewport"] { width: fit-content; max-width: 100%; border-radius: var(--_radius); }
[part~="viewport"].clipped { overflow: hidden; }
[part~="viewport"]:focus-visible { outline: 2px solid var(--_accent); outline-offset: 2px; }
canvas { display: block; max-width: 100%; height: auto; background: var(--_canvas); border-radius: var(--_radius); }
[part~="inspector"] { display: flex; flex-direction: column; gap: .75rem; min-width: 0; }
select, button, input { font: inherit; color: inherit; }
select, button, input[type=number] { padding: .35rem .6rem; border: 1px solid var(--_border); border-radius: var(--_radius); background: var(--_control); min-width: 0; }
input[type=range], input[type=checkbox] { accent-color: var(--_accent); }
button:disabled { opacity: .45; }
button[aria-pressed=true] { border-color: var(--_accent); box-shadow: inset 0 0 0 1px var(--_accent); }
button[part~="export"] { background: var(--_accent); border-color: var(--_accent); color: var(--_accent-text); }
button:focus-visible, select:focus-visible, input:focus-visible, summary:focus-visible { outline: 2px solid var(--_accent); outline-offset: 2px; }
.buttons { display: flex; flex-wrap: wrap; gap: .4rem; }
ol { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .5rem; }
li, [part~="geometry"], [part~="selection"] { border: 1px solid var(--_border); border-radius: var(--_radius); padding: .5rem; }
.step-header { display: flex; align-items: center; gap: .4rem; }
.step-header strong { flex: 1; min-width: 0; }
summary { cursor: pointer; }
details details, li > details { margin-top: .4rem; }
.control { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: .1rem .5rem; margin-top: .4rem; }
.control.buttons { display: flex; }
.control.buttons > button { flex: 1 0 auto; max-width: 100%; }
.control > label { grid-column: 1 / -1; }
.control.inline > label { grid-column: auto; }
.control input[type=range] { width: 100%; margin: 0; }
.control > select { grid-column: 1 / -1; }
.control input[type=color] { width: 3em; height: 1.8em; padding: 0; }
.kernel { grid-column: 1 / -1; display: grid; gap: 3px; }
.kernel input[type=number] { width: 100%; padding: 2px; text-align: right; font-size: 12px; appearance: textfield; }
.curve { grid-column: 1 / -1; margin-top: .4rem; }
.curve-host { aspect-ratio: 1; max-width: 240px; padding: 6px; }
.curve-editor { width: 100%; height: 100%; display: block; touch-action: none; cursor: crosshair; overflow: visible; }
.curve-bg { fill: var(--_control); }
.curve-grid line { stroke: var(--_border); vector-effect: non-scaling-stroke; }
.curve-diagonal { stroke-dasharray: 3 3; }
.curve-line { fill: none; stroke: var(--_accent); stroke-width: 2; vector-effect: non-scaling-stroke; }
.curve-point { fill: var(--_bg); stroke: var(--_text); stroke-width: 1.5; vector-effect: non-scaling-stroke; cursor: grab; }
.curve-point:focus { outline: none; stroke: var(--_accent); stroke-width: 3; }
.before { position: absolute; inset: 0; width: 100%; height: 100%; clip-path: inset(0 calc(100% - var(--split)) 0 0); pointer-events: none; }
.split-line { position: absolute; top: 0; bottom: 0; left: var(--split); width: calc(24px / var(--zoom, 1)); transform: translateX(-50%); cursor: ew-resize; touch-action: none; outline: none; }
.split-line::before { content: ''; position: absolute; inset: 0 calc(50% - 1px / var(--zoom, 1)); background: #fff; box-shadow: 0 0 calc(2px / var(--zoom, 1)) rgb(0 0 0 / .9); }
.split-line:focus-visible::before { background: var(--_accent); inset: 0 calc(50% - 2px / var(--zoom, 1)); }
[part~="histogram"] { width: 100%; height: 80px; background: #1b1d24; image-rendering: pixelated; }
.overlay { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
.mask-overlay { overflow: hidden; }
.mask-handle { r: calc(7px * var(--px, 1)); fill: rgb(255 255 255 / .9); stroke: rgb(0 0 0 / .7); stroke-width: calc(1.5px * var(--px, 1)); pointer-events: all; cursor: grab; touch-action: none; }
.mask-handle:focus-visible, .crop-body:focus-visible { outline: none; stroke: var(--_accent); stroke-width: calc(3px * var(--px, 1)); }
.mask-guide, .mask-edge { fill: none; stroke: rgb(255 255 255 / .85); stroke-width: calc(1.5px * var(--px, 1)); filter: drop-shadow(0 0 1px rgb(0 0 0 / .8)); }
.mask-guide, .mask-inner { stroke-dasharray: calc(6px * var(--px, 1)) calc(4px * var(--px, 1)); }
.overlay.painting { pointer-events: all; cursor: none; touch-action: none; }
.overlay.painting.wand { cursor: crosshair; }
.shape-preview { fill: rgb(255 255 255 / .2); stroke: var(--_accent); stroke-width: calc(2px * var(--px, 1)); stroke-dasharray: calc(6px * var(--px, 1)); pointer-events: none; }
.brush-cursor { fill: none; stroke: rgb(255 255 255 / .9); stroke-width: calc(1.5px * var(--px, 1)); filter: drop-shadow(0 0 1px rgb(0 0 0 / .9)); pointer-events: none; }
.crop-shade { fill: rgb(0 0 0 / .55); fill-rule: evenodd; pointer-events: none; }
.crop-body { fill: transparent; stroke: rgb(255 255 255 / .9); stroke-width: calc(1.5px * var(--px, 1)); pointer-events: all; cursor: move; touch-action: none; }
@media (pointer: coarse) { .mask-handle { r: calc(14px * var(--px, 1)); } }
.picture { display: flex; flex-direction: column; gap: .5rem; min-width: 0; }
[part~="strip"] { display: flex; gap: .5rem; overflow-x: auto; padding: 4px; }
.strip-list { flex-direction: row; }
.strip-empty { align-self: center; margin: 0; color: var(--_muted); }
[hidden] { display: none; }
.frame { position: relative; flex: none; width: 124px; padding: 4px; display: flex; flex-direction: column; gap: 4px; }
.frame-original { border: 1px solid var(--_border); border-radius: var(--_radius); }
.frame canvas { width: 100%; aspect-ratio: 3 / 2; object-fit: cover; }
.frame.selected { border-color: var(--_accent); }
.frame.disabled canvas, .frame.beyond canvas { opacity: .4; }
.frame.dragging { opacity: .5; }
.frame.drop-before::before, .frame.drop-after::after { content: ''; position: absolute; top: 0; bottom: 0; width: 3px; background: var(--_accent); }
.frame.drop-before::before { left: -6px; }
.frame.drop-after::after { right: -6px; }
.frame-bar { display: flex; align-items: center; gap: 4px; min-width: 0; }
.frame-bar .step-title { flex: 1; border: 0; background: none; padding: 2px 0; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.frame-tools { display: flex; justify-content: space-between; }
.frame-tools button { padding: 0 6px; font-size: 12px; }
.empty, .hint, [part~="status"] { color: var(--_muted); margin: 0; }
.hint { margin-top: .4rem; }
`;
