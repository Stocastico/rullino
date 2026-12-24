import type { Geometry } from '@rullino/core';
import { describe, expect, it } from 'vitest';
import { createCropOverlay, fitAspect } from './crop-overlay';
import { at, press, svgBox } from './test-utils';

const round = (o: object) => JSON.parse(JSON.stringify(o, (_, v) => (typeof v === 'number' ? +v.toFixed(3) : v)));

describe('crop overlay', () => {
  const setup = () => {
    const svg = svgBox(200, 100);
    const changes: Geometry['crop'][] = [];
    const overlay = createCropOverlay(svg, (c) => changes.push(c));
    overlay.show({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 }, 400, 200, undefined);
    const handle = (name: string) => svg.querySelector(`[data-handle=${name}]`)!;
    return { svg, changes, overlay, handle };
  };

  it('shows a shaded frame with four corner handles in frame pixels, and hides', () => {
    const { svg, overlay, handle } = setup();
    expect(svg.getAttribute('viewBox')).toBe('0 0 400 200');
    expect([handle('tl').getAttribute('cx'), handle('br').getAttribute('cy')]).toEqual(['100', '150']);
    overlay.hide();
    expect(svg.children.length).toBe(0);
  });

  it('moves the body inside the frame and drags corners against the opposite one', () => {
    const { svg, changes, handle } = setup();
    const body = svg.querySelector('.crop-body')!;
    const g = press(body, ...at(svg, 0.5, 0.5));
    g.move(...at(svg, 0.6, 0.55));
    g.move(...at(svg, 2, 2)); // clamped to the frame
    g.up();
    expect(round(changes.at(-1)!)).toEqual({ x: 0.5, y: 0.5, width: 0.5, height: 0.5 });
    const c = press(handle('tl'), ...at(svg, 0.5, 0.5));
    c.move(...at(svg, 0.25, 0.75));
    c.up();
    // The bottom-right corner (1, 1) stays put.
    expect(round(changes.at(-1)!)).toEqual({ x: 0.25, y: 0.75, width: 0.75, height: 0.25 });
  });

  it('keeps a size minimum and the aspect ratio while dragging a corner', () => {
    const svg = svgBox(200, 100);
    const changes: Geometry['crop'][] = [];
    const overlay = createCropOverlay(svg, (c) => changes.push(c));
    overlay.show({ x: 0, y: 0, width: 1, height: 1 }, 400, 200, 1);
    const g = press(svg.querySelector('[data-handle=br]')!, ...at(svg, 1, 1));
    g.move(...at(svg, 0.3, 0.9));
    g.up();
    const c = changes.at(-1)!;
    expect((c.width * 400) / (c.height * 200)).toBeCloseTo(1, 6);
    overlay.show({ x: 0, y: 0, width: 1, height: 1 }, 400, 200, undefined);
    const tiny = press(svg.querySelector('[data-handle=br]')!, ...at(svg, 1, 1));
    tiny.move(...at(svg, -1, -1));
    tiny.up();
    expect(changes.at(-1)!.width).toBeCloseTo(0.02, 6);
  });

  it('fitAspect returns the largest centred rectangle of a pixel aspect', () => {
    expect(round(fitAspect({ x: 0, y: 0, width: 1, height: 1 }, 400, 200, 1))).toEqual({ x: 0.25, y: 0, width: 0.5, height: 1 });
    expect(round(fitAspect({ x: 0, y: 0, width: 1, height: 1 }, 400, 200, 4))).toEqual({ x: 0, y: 0.25, width: 1, height: 0.5 });
  });
});

describe('crop overlay from the keyboard', () => {
  const key = (node: Element, k: string, shiftKey = false) => {
    const e = new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true, cancelable: true });
    node.dispatchEvent(e);
    return e;
  };

  it('arrow keys move a focused corner or the whole frame, Shift ten times further, other keys are left alone', () => {
    const svg = svgBox(200, 100);
    const changes: Geometry['crop'][] = [];
    createCropOverlay(svg, (c) => changes.push(c), (name) => `Ritaglio ${name}`).show({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 }, 400, 200, undefined);
    const tl = svg.querySelector<SVGElement>('[data-handle=tl]')!;
    tl.focus();
    expect(document.activeElement).toBe(tl);
    expect(tl.getAttribute('aria-label')).toBe('Ritaglio tl');
    expect(key(tl, 'ArrowLeft').defaultPrevented).toBe(true);
    expect(round(changes.at(-1)!)).toEqual({ x: 0.24, y: 0.25, width: 0.51, height: 0.5 });
    const body = svg.querySelector('.crop-body')!;
    expect(body.getAttribute('aria-label')).toBe('Ritaglio body');
    key(body, 'ArrowDown', true);
    expect(round(changes.at(-1)!)).toEqual({ x: 0.24, y: 0.35, width: 0.51, height: 0.5 });
    expect(key(body, 'Tab').defaultPrevented).toBe(false);
    expect(changes).toHaveLength(2);
  });
});
