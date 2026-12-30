import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineRullinoEditor, type RullinoEditor } from './element';
import { at, press } from './test-utils';

// How the picture is looked at, which is no part of the edit: zoom and pan, the split with the original, the histogram.

defineRullinoEditor();
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

/** Left half dark, right half light. */
const picture = (w: number, h: number) => {
  const img = new ImageData(w, h);
  for (let i = 0; i < w * h; i++) img.data.set(i % w < w / 2 ? [40, 40, 40, 255] : [160, 160, 160, 255], i * 4);
  return img;
};
const make = async (steps: unknown[] = [], w = 300, h = 200) => {
  const el = document.createElement('rullino-editor') as RullinoEditor;
  el.style.width = '900px';
  document.body.append(el);
  el.image = picture(w, h);
  el.document = { version: 2, steps };
  await el.whenRendered();
  const $ = <T extends Element = HTMLElement>(s: string) => el.shadowRoot!.querySelector<T>(s)!;
  const changes: unknown[] = [];
  el.addEventListener('change', (e) => changes.push(e));
  return {
    el,
    $,
    changes,
    stage: $('[part=stage]'),
    red: (s: string, u: number) => {
      const c = $<HTMLCanvasElement>(s);
      return c.getContext('2d')!.getImageData(Math.floor(u * c.width), c.height >> 1, 1, 1).data[0]!;
    },
    key: (target: Element, key: string, init: KeyboardEventInit = {}) => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true, ...init })),
    /** How many times larger than at rest the picture is on screen. */
    zoom: () => $('[part=stage]').getBoundingClientRect().width / $('[part=stage]').offsetWidth,
  };
};
const invert = { filter: 'invert', params: {} };

describe('zoom', () => {
  it('has buttons for in, out and fit, which shows the zoom; what is enlarged is clipped to its place', async () => {
    const e = await make();
    const place = e.$('[part=viewport]').getBoundingClientRect();
    expect(e.$('#zoom-fit').textContent).toBe('Fit');
    e.$('#zoom-in').click();
    e.$('#zoom-in').click();
    expect(e.zoom()).toBeCloseTo(2, 2);
    expect(e.$('#zoom-fit').textContent).toBe('200%');
    expect(e.$('[part=viewport]').getBoundingClientRect()).toEqual(place);
    expect(getComputedStyle(e.$('[part=viewport]')).overflowX).toBe('hidden');
    e.$('#zoom-out').click();
    expect(e.zoom()).toBeCloseTo(Math.SQRT2, 2);
    e.$('#zoom-fit').click();
    expect(e.zoom()).toBe(1);
    expect(getComputedStyle(e.$('[part=viewport]')).overflowX).toBe('visible'); // handles at the edges are whole
    expect(e.changes).toEqual([]);
  });

  it('on the picture: +, - and 0 zoom, the arrows pan; not in a field, nor from a handle', async () => {
    const e = await make([{ filter: 'exposure', params: {} }]);
    const view = e.$('[part=viewport]');
    e.key(view, '+');
    e.key(view, '+');
    expect(e.zoom()).toBeCloseTo(2, 2);
    const left = () => e.stage.getBoundingClientRect().left;
    const before = left();
    expect(e.key(view, 'ArrowRight')).toBe(false);
    expect(left()).toBeLessThan(before - 10); // looks further to the right
    e.key(view, 'ArrowLeft');
    expect(left()).toBeCloseTo(before, 1);
    e.key(view, '-');
    expect(e.zoom()).toBeCloseTo(Math.SQRT2, 2);
    e.key(e.$('input[type=range]'), '+');
    e.key(view, '+', { ctrlKey: true }); // the browser's own zoom
    expect(e.zoom()).toBeCloseTo(Math.SQRT2, 2);
    e.key(view, '0');
    expect(e.zoom()).toBe(1);
    expect(e.key(view, 'ArrowRight')).toBe(true); // nothing to pan: the page may scroll
  });

  it('a new picture is shown whole; the zoom stays while the edit changes', async () => {
    const e = await make();
    e.$('#zoom-in').click();
    e.el.addStep('invert');
    await e.el.whenRendered();
    expect(e.zoom()).toBeCloseTo(Math.SQRT2, 2);
    e.el.image = picture(120, 200);
    await e.el.whenRendered();
    expect(e.zoom()).toBe(1);
  });

  it('a large picture gets more detail when it is enlarged, at the same size on the page', async () => {
    const e = await make([], 3000, 1500);
    e.el.style.width = '1600px'; // room for more than the preview's 960 px
    const canvas = e.$<HTMLCanvasElement>('canvas');
    expect([canvas.width, canvas.height]).toEqual([960, 480]);
    const shown = canvas.offsetWidth;
    for (let i = 0; i < 4; i++) e.$('#zoom-in').click();
    await e.el.whenRendered();
    expect([canvas.width, canvas.height]).toEqual([2048, 1024]);
    expect(canvas.offsetWidth).toBe(shown);
    expect(e.zoom()).toBeCloseTo(4, 1);
    e.$('#zoom-fit').click();
    await e.el.whenRendered();
    expect(canvas.width).toBe(960);
  });

  it('counts the pixels of the screen, and shows single ones as squares once they are large', async () => {
    vi.stubGlobal('devicePixelRatio', 2);
    const e = await make([], 3000, 1500);
    e.el.style.width = '500px';
    const canvas = e.$<HTMLCanvasElement>('canvas');
    e.$('#zoom-in').click();
    e.$('#zoom-fit').click(); // at rest the smaller one is enough
    await e.el.whenRendered();
    expect(canvas.width).toBe(960);
    e.$('#zoom-in').click(); // at most 500 px x 1.4 x 2
    await e.el.whenRendered();
    expect(canvas.width).toBe(2048);
    expect(getComputedStyle(canvas).imageRendering).toBe('auto');
    for (let i = 0; i < 6; i++) e.$('#zoom-in').click();
    expect(getComputedStyle(canvas).imageRendering).toBe('pixelated');
  });

  it('Space is the page\'s own outside the element', async () => {
    const e = await make();
    e.$('#zoom-in').click();
    const space = (t: Element) => t.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true, composed: true, cancelable: true }));
    expect(space(document.body)).toBe(true);
    expect(space(e.$('[part=viewport]'))).toBe(false);
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
  });

  it('the handles on the picture keep their size on screen, and still follow the pointer', async () => {
    const e = await make();
    e.$('#g-crop').click();
    await e.el.whenRendered();
    const corner = () => e.$('.crop-overlay .mask-handle').getBoundingClientRect().width;
    const before = corner();
    e.$('#zoom-in').click();
    e.$('#zoom-in').click();
    expect(corner()).toBeCloseTo(before, 0);
    const { left } = e.stage.getBoundingClientRect();
    e.key(e.$('.crop-overlay .mask-handle'), 'ArrowRight'); // moves the corner, not the view
    expect(e.stage.getBoundingClientRect().left).toBe(left);
    e.key(e.$('.crop-overlay .mask-handle'), 'ArrowLeft');
    const g = press(e.$('.crop-overlay .mask-handle'), ...at(e.stage, 0, 0));
    g.move(...at(e.stage, 0.25, 0.25));
    g.up();
    const crop = (e.el.document as { nodes: [{ geometry: { crop: { x: number; y: number } } }] }).nodes[0].geometry.crop;
    expect([crop.x, crop.y]).toEqual([expect.closeTo(0.25, 2), expect.closeTo(0.25, 2)]);
  });
});

describe('the size of the export', () => {
  it('does not shrink the preview', async () => {
    const e = await make();
    e.el.document = { version: 2, steps: [], output: { longSide: 30 } };
    await e.el.whenRendered();
    expect(e.$<HTMLCanvasElement>('canvas').width).toBe(300);
    expect((e.el.document as { output: { longSide: number } }).output.longSide).toBe(30);
  });
});

describe('split view', () => {
  it('shows the original as framed on one side of a line that the pointer and the arrow keys move', async () => {
    const e = await make([invert]);
    expect(e.$('#split-line')).toBeNull();
    e.$('#split').click();
    await e.el.whenRendered();
    expect(e.$('#split').getAttribute('aria-pressed')).toBe('true');
    expect([e.red('[part=preview]', 0.1), e.red('.before', 0.1)]).toEqual([215, 40]);
    const line = e.$('#split-line');
    const place = () => (line.getBoundingClientRect().left + line.getBoundingClientRect().right) / 2;
    expect([line.getAttribute('role'), line.getAttribute('aria-valuenow')]).toEqual(['slider', '50']);
    expect(place()).toBeCloseTo(at(e.stage, 0.5, 0)[0], 0);
    const g = press(line, ...at(e.stage, 0.5, 0.5));
    g.move(...at(e.stage, 0.25, 0.5));
    g.up();
    expect(line.getAttribute('aria-valuenow')).toBe('25');
    expect(place()).toBeCloseTo(at(e.stage, 0.25, 0)[0], 0);
    expect(getComputedStyle(e.$('.before')).clipPath).toContain('75%');
    e.key(line, 'ArrowRight');
    expect(line.getAttribute('aria-valuenow')).toBe('26');
    e.key(line, 'Home');
    expect(line.getAttribute('aria-valuenow')).toBe('0');
    e.key(line, 'ArrowLeft');
    expect(line.getAttribute('aria-valuenow')).toBe('0');
    expect(e.changes).toEqual([]); // it changes how the picture is seen, not the edit
    e.$('#split').click();
    expect(e.$('.before')).toBeNull();
  });

  it('follows the framing, and gives way to what is edited on the picture and to the whole original', async () => {
    const e = await make([invert]);
    e.$('#split').click();
    await e.el.whenRendered();
    e.$('#g-left').click();
    await e.el.whenRendered();
    const before = e.$<HTMLCanvasElement>('.before');
    expect([before.width, before.height]).toEqual([200, 300]);
    e.$('#g-crop').click();
    await e.el.whenRendered();
    expect(e.$('.before')).toBeNull();
    e.$('#g-crop').click();
    await e.el.whenRendered();
    expect(e.$('.before')).not.toBeNull();
    e.$('#compare').click();
    expect(e.$('.before')).toBeNull();
    e.el.image = picture(80, 80);
    e.$('#compare').click();
    await e.el.whenRendered();
    expect(e.$<HTMLCanvasElement>('.before').width).toBe(80);
  });
});

describe('histogram', () => {
  it('is there with the attribute, and follows what is shown', async () => {
    const e = await make([{ filter: 'exposure', params: { ev: 0 } }]);
    expect(e.$('[part=histogram]')).toBeNull();
    e.el.setAttribute('histogram', '');
    await e.el.whenRendered();
    const mean = () => Number(e.$('[part=histogram]').dataset.mean);
    expect(mean()).toBeCloseTo(100, 0);
    e.el.document = { version: 2, steps: [invert] };
    await e.el.whenRendered();
    expect(mean()).toBeCloseTo(155, 0);
    e.$('#compare').click();
    await e.el.whenRendered();
    expect(mean()).toBeCloseTo(100, 0);
    expect(e.$('[part=histogram]').getAttribute('aria-label')).toBe('Histogram');
    e.el.removeAttribute('histogram');
    expect(e.$('[part=histogram]')).toBeNull();
  });
});
