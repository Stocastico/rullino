import { createRasterMask, type LinearMask, type Mask, type RadialMask, type RasterMask, type Vec2 } from '@rullino/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { createMaskOverlay, type OverlayTools } from './mask-overlay';
import { at, press, svgBox } from './test-utils';

const round = (o: unknown) => JSON.parse(JSON.stringify(o, (_, v) => (typeof v === 'number' ? +v.toFixed(3) : v)));
const coverage = (m: Mask) => (m as RasterMask).raster.data.reduce((a, b) => a + b, 0);
const LINEAR: LinearMask = { kind: 'linear', from: [0.5, 0.25], to: [0.5, 0.75] };
const RADIAL: RadialMask = { kind: 'radial', center: [0.5, 0.5], radius: [0.3, 0.3], feather: 0.5 };
const tools = { tool: 'paint' as ReturnType<OverlayTools['tool']> };
beforeEach(() => void (tools.tool = 'paint'));

describe('mask overlay', () => {
  const setup = (mask: Mask | undefined, wandCalls: [Vec2, boolean][] = [], objectCalls: [Vec2, boolean][] = []) => {
    const svg = svgBox(200, 100);
    const changes: Mask[] = [];
    let drags = 0;
    const overlay = createMaskOverlay(svg, (m) => changes.push(m), () => drags++, {
      tool: () => tools.tool,
      brush: () => ({ radius: 0.05, hardness: 1, erase: false }),
      wand: (uv, subtract) => wandCalls.push([uv, subtract]),
      object: (uv, subtract) => objectCalls.push([uv, subtract]),
      fit: (m) => m,
    });
    overlay.show(mask, 400, 200);
    return { svg, changes, overlay, drags: () => drags, handle: (n: string) => svg.querySelector(`[data-handle=${n}]`)! };
  };

  it('drags the ends of a linear gradient (clamped), refusing to make them coincide', () => {
    const { svg, changes, handle, drags } = setup(LINEAR);
    expect(handle('from').getAttribute('cy')).toBe('50');
    const g = press(handle('from'), ...at(svg, 0.5, 0.25));
    g.move(...at(svg, 0.2, -1));
    g.move(...at(svg, 0.5, 0.75)); // onto 'to': refused
    g.up();
    expect(drags()).toBe(1);
    expect(round(changes.map((m) => (m as LinearMask).from))).toEqual([[0.2, 0]]);
    expect(svg.querySelectorAll('.mask-edge').length).toBe(2);
  });

  it('moves a radial mask and resizes its axes in units of the longer side', () => {
    const { svg, changes, handle } = setup(RADIAL);
    const c = press(handle('center'), ...at(svg, 0.5, 0.5));
    c.move(...at(svg, 0.4, 0.6));
    c.up();
    expect(round((changes.at(-1) as RadialMask).center)).toEqual([0.4, 0.6]);
    const rx = press(handle('rx'), 0, 0);
    rx.move(...at(svg, 0.9, 0.6));
    rx.up();
    // |0.9 − 0.4| · 400 px / 400 px (longer side)
    expect((changes.at(-1) as RadialMask).radius[0]).toBeCloseTo(0.5, 3);
    const ry = press(handle('ry'), 0, 0);
    ry.move(...at(svg, 0.4, 0.6)); // zero: kept at the minimum
    ry.up();
    expect((changes.at(-1) as RadialMask).radius[1]).toBeCloseTo(0.01, 6);
  });

  it('paints a brush stroke, and sends wand clicks (Alt subtracts) to the caller', () => {
    const wandCalls: [Vec2, boolean][] = [];
    const { svg, changes, overlay } = setup({ kind: 'raster', raster: createRasterMask(40, 20) }, wandCalls);
    expect(svg.classList.contains('painting')).toBe(true);
    const g = press(svg, ...at(svg, 0.2, 0.5));
    g.move(...at(svg, 0.8, 0.5));
    g.up();
    expect(changes.length).toBe(2);
    expect(coverage(changes.at(-1)!)).toBeGreaterThan(coverage(changes[0]!));
    svg.dispatchEvent(new PointerEvent('pointerleave'));
    tools.tool = 'wand';
    svg.dispatchEvent(new PointerEvent('pointermove', { clientX: 10, clientY: 10 }));
    expect(svg.classList.contains('wand')).toBe(true);
    press(svg, ...at(svg, 0.5, 0.5), { altKey: true });
    expect(round(wandCalls)).toEqual([[[0.5, 0.5], true]]);
    const objectCalls: [Vec2, boolean][] = [];
    const other = setup({ kind: 'raster', raster: createRasterMask(40, 20) }, [], objectCalls);
    tools.tool = 'object';
    press(other.svg, ...at(other.svg, 0.25, 0.75));
    press(other.svg, ...at(other.svg, 0.5, 0.5), { altKey: true });
    expect(round(objectCalls)).toEqual([[[0.25, 0.75], false], [[0.5, 0.5], true]]);
    expect(other.changes).toHaveLength(0); // no painting in object mode
    // Switching kind rebuilds: no more brush handlers.
    overlay.show(undefined, 400, 200);
    expect([svg.children.length, svg.classList.contains('painting'), svg.onpointerdown]).toEqual([0, false, null]);
  });

  describe('selection shapes', () => {
    const raster = () => ({ kind: 'raster', raster: createRasterMask(40, 20) }) as RasterMask;
    const value = (m: Mask, x: number, y: number) => (m as RasterMask).raster.data[y * (m as RasterMask).raster.width + x]!;

    it('a rectangle: a preview follows the drag, the box is filled on release (Alt removes it)', () => {
      tools.tool = 'rect';
      const { svg, changes, drags } = setup(raster());
      const g = press(svg, ...at(svg, 0.25, 0.25));
      expect(drags()).toBe(1);
      g.move(...at(svg, 0.75, 0.75));
      expect(svg.querySelector('.shape-preview')).not.toBeNull();
      expect(changes).toHaveLength(0);
      g.up();
      expect(svg.querySelector('.shape-preview')).toBeNull();
      expect(changes).toHaveLength(1);
      expect([value(changes[0]!, 20, 10), value(changes[0]!, 5, 10), value(changes[0]!, 20, 2)]).toEqual([1, 0, 0]);
      // Alt on the same box takes it away again (the overlay keeps the mask it edited)
      const sub = press(svg, ...at(svg, 0.25, 0.25), { altKey: true });
      sub.move(...at(svg, 0.75, 0.75));
      sub.up();
      expect(coverage(changes.at(-1)!)).toBe(0);
    });

    it('an ellipse fills the ellipse in its box, not the corners', () => {
      tools.tool = 'ellipse';
      const { svg, changes } = setup(raster());
      const g = press(svg, ...at(svg, 0.1, 0.1));
      g.move(...at(svg, 0.9, 0.9));
      expect(svg.querySelector('.shape-preview')!.tagName).toBe('ellipse');
      g.up();
      expect([value(changes[0]!, 20, 10), value(changes[0]!, 4, 2)]).toEqual([1, 0]);
    });

    it('a lasso follows the pointer and fills the closed outline on release', () => {
      tools.tool = 'lasso';
      const { svg, changes } = setup(raster());
      const g = press(svg, ...at(svg, 0.2, 0.2));
      g.move(...at(svg, 0.8, 0.2));
      g.move(...at(svg, 0.8, 0.8));
      expect(svg.querySelector('.shape-preview')!.tagName).toBe('polyline');
      g.up();
      expect(svg.querySelector('.shape-preview')).toBeNull();
      // the triangle (0.2, 0.2) (0.8, 0.2) (0.8, 0.8): inside near its right edge, outside the lower left
      expect([value(changes[0]!, 30, 8), value(changes[0]!, 10, 15)]).toEqual([1, 0]);
    });

    it('a click without a drag fills nothing and records no edit', () => {
      for (const tool of ['rect', 'ellipse', 'lasso'] as const) {
        tools.tool = tool;
        const { svg, changes } = setup(raster());
        const g = press(svg, ...at(svg, 0.5, 0.5));
        g.up();
        expect(changes, tool).toHaveLength(0);
        expect(svg.querySelector('.shape-preview')).toBeNull();
      }
    });
  });
});

describe('mask overlay from the keyboard', () => {
  it('arrow keys move a focused handle, which has a name', () => {
    const svg = svgBox(200, 100);
    const changes: Mask[] = [];
    const overlay = createMaskOverlay(svg, (m) => changes.push(m), () => {}, { tool: () => 'paint', brush: () => ({ radius: 0.1, hardness: 1 }), wand() {}, object() {}, fit: (m) => m, label: (n) => `Maschera ${n}` });
    overlay.show(LINEAR, 400, 200);
    const from = svg.querySelector<SVGElement>('[data-handle=from]')!;
    expect([from.getAttribute('tabindex'), from.getAttribute('aria-label')]).toEqual(['0', 'Maschera from']);
    const press = (n: Element, key: string, shiftKey = false) => n.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }));
    press(from, 'ArrowRight');
    press(from, 'ArrowUp', true);
    expect(round((changes.at(-1) as LinearMask).from)).toEqual([0.51, 0.15]);
    overlay.show(RADIAL, 400, 200);
    press(svg.querySelector('[data-handle=rx]')!, 'ArrowRight', true);
    expect((changes.at(-1) as RadialMask).radius[0]).toBeCloseTo(0.4, 6);
  });
});
