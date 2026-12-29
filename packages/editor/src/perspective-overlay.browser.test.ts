import { describe, expect, it } from 'vitest';
import { createPerspectiveOverlay, UNIT_QUAD, type Quad } from './perspective-overlay';
import { at, press, svgBox } from './test-utils';

const round = (o: object) => JSON.parse(JSON.stringify(o, (_, v) => (typeof v === 'number' ? +v.toFixed(3) : v)));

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

  it('corners move with the arrow keys and have names', () => {
    const svg = svgBox(200, 200);
    const quads: Quad[] = [];
    createPerspectiveOverlay(svg, (q) => quads.push(q), (h) => `corner ${h}`).show(UNIT_QUAD, 100, 100);
    const br = svg.querySelector('[data-handle=p2]')!;
    expect([br.getAttribute('aria-label'), br.getAttribute('tabindex')]).toEqual(['corner br', '0']);
    br.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true }));
    br.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    expect(round(quads.at(-1)!)).toEqual([[0, 0], [1, 0], [0.9, 0.99], [0, 1]]);
  });
});
