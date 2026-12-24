import { IDENTITY_GEOMETRY, type Geometry } from '@rullino/core';
import { describe, expect, it } from 'vitest';
import { renderGeometryControls, type Aspect, type EditMode } from './geometry-ui';
import { drawHistogram } from './histogram-view';
import { createPerspectiveOverlay, UNIT_QUAD, type Quad } from './perspective-overlay';
import { at, press, svgBox } from '../../../packages/editor/src/test-utils';

const round = (o: object) => JSON.parse(JSON.stringify(o, (_, v) => (typeof v === 'number' ? +v.toFixed(3) : v)));

describe('drawHistogram', () => {
  it('sizes the canvas, draws the channels and records the mean luminosity', () => {
    const canvas = document.createElement('canvas');
    const bins = () => new Uint32Array(256);
    const h = { red: bins(), green: bins(), blue: bins(), luma: bins(), count: 4 };
    h.red[10] = 4;
    h.luma[100] = 2;
    h.luma[200] = 2;
    drawHistogram(canvas, h);
    expect([canvas.width, canvas.height]).toEqual([256, 100]);
    expect(canvas.dataset.mean).toBe('150.0');
    const px = canvas.getContext('2d')!.getImageData(10, 99, 1, 1).data;
    expect(px[0]).toBeGreaterThan(100); // the red bar
    drawHistogram(canvas, { ...h, count: 0 });
    expect(canvas.dataset.mean).toBe('0');
  });
});

describe('perspective overlay', () => {
  it('moves a corner, refuses non-convex quads and clamps to the frame', () => {
    const svg = svgBox(200, 200);
    const quads: Quad[] = [];
    const overlay = createPerspectiveOverlay(svg, (q) => quads.push(q));
    overlay.show(UNIT_QUAD, 100, 100);
    expect(svg.querySelectorAll('[data-handle]').length).toBe(4);
    const p0 = svg.querySelector('[data-handle=p0]')!;
    const g = press(p0, ...at(svg, 0, 0));
    g.move(...at(svg, 0.1, 0.2));
    g.move(...at(svg, 0.9, 0.9)); // past the opposite corner: not convex, refused
    g.move(...at(svg, -1, -1)); // clamped to (0, 0)
    g.up();
    expect(round(quads)).toEqual([round([[0.1, 0.2], [1, 0], [1, 1], [0, 1]]), round(UNIT_QUAD)]);
    expect(p0.getAttribute('cx')).toBe('0');
    overlay.hide();
    expect(svg.children.length).toBe(0);
  });
});

describe('geometry panel', () => {
  const setup = () => {
    const root = document.createElement('div');
    document.body.append(root);
    let geometry: Geometry = IDENTITY_GEOMETRY;
    let mode: EditMode = 'none';
    const log: unknown[] = [];
    const controls = renderGeometryControls(
      root,
      () => geometry,
      (g, dragging) => {
        geometry = g;
        log.push(dragging ? 'drag' : 'commit');
      },
      { mode: () => mode, setMode: (m) => (mode = m), setAspect: (a: Aspect) => log.push(a) },
    );
    const q = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
    return { root, q, log, controls, get: () => geometry, mode: () => mode };
  };

  it('turns and flips what is shown, resets, and straightens while dragging', () => {
    const { q, get, log } = setup();
    q<HTMLButtonElement>('[data-action=rotate-right]').click();
    expect(get().rotate).toBe(90);
    q<HTMLButtonElement>('[data-action=rotate-left]').click();
    q<HTMLButtonElement>('[data-action=flip-h]').click();
    q<HTMLButtonElement>('[data-action=flip-v]').click();
    expect([get().rotate, get().flipH, get().flipV]).toEqual([0, true, true]);
    const s = q<HTMLInputElement>('[data-action=straighten]');
    s.value = '12.5';
    s.dispatchEvent(new Event('input'));
    expect(get().straighten).toBe(12.5);
    expect(log.at(-1)).toBe('drag');
    s.dispatchEvent(new Event('dblclick'));
    expect(get().straighten).toBe(0);
    q<HTMLButtonElement>('[data-action=geometry-reset]').click();
    expect(get()).toBe(IDENTITY_GEOMETRY);
  });

  it('toggles crop / perspective mode: Done label, the other button disabled; aspect goes to the editor', () => {
    const { q, mode, log } = setup();
    q<HTMLButtonElement>('[data-action=crop-mode]').click();
    expect(mode()).toBe('crop');
    expect(q<HTMLButtonElement>('[data-action=crop-done]').textContent).toBe('Done');
    expect(q<HTMLButtonElement>('[data-action=perspective-mode]').disabled).toBe(true);
    q<HTMLButtonElement>('[data-action=crop-done]').click();
    expect(mode()).toBe('none');
    const aspect = q<HTMLSelectElement>('[data-action=crop-aspect]');
    aspect.value = '16:9';
    aspect.dispatchEvent(new Event('change'));
    expect(log.at(-1)).toBe('16:9');
  });
});
