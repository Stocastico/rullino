import { createImage, type LinearImage } from '@rullino/core';
import { page } from 'vitest/browser';
import { afterEach, describe, expect, it } from 'vitest';
import { defineRullinoEditor, type RullinoEditor } from './element';
import { DEFAULT_STRINGS } from './strings';
import { at, press } from './test-utils';

// What a document cannot hold by itself: images the page computes (the fill of an object removal, a
// depth map), which it names, and the selection shared by steps, which it repeats.

defineRullinoEditor();

interface Step {
  filter: string;
  params: Record<string, { ref: string } | number>;
  mask?: { kind: string; data?: string };
}

/** Left half dark, right half light. */
const picture = (w = 60, h = 40) => {
  const img = new ImageData(w, h);
  for (let i = 0; i < w * h; i++) img.data.set(i % w < w / 2 ? [40, 40, 40, 255] : [160, 160, 160, 255], i * 4);
  return img;
};
const flat = (v: number, w = 60, h = 40): LinearImage => createImage(w, h, Float32Array.from({ length: w * h * 4 }, (_, i) => (i % 4 === 3 ? 1 : v)));

const make = async (steps: unknown[] = [], setup: (el: RullinoEditor) => void = () => {}) => {
  const el = document.createElement('rullino-editor') as RullinoEditor;
  document.body.append(el);
  setup(el);
  el.image = picture();
  el.document = { version: 2, steps };
  await el.whenRendered();
  const root = el.shadowRoot!;
  const $ = <T extends Element = HTMLElement>(s: string) => {
    const found = root.querySelector<T>(s);
    if (!found) throw new Error(`no ${s}`);
    return found;
  };
  const canvas = $<HTMLCanvasElement>('canvas');
  return {
    el,
    $,
    has: (s: string) => root.querySelector(s) !== null,
    steps: () => (el.document as { nodes: [{ steps: Step[] }] }).nodes[0].steps,
    pixel: (u: number, v: number) => canvas.getContext('2d')!.getImageData(Math.floor(u * canvas.width), Math.floor(v * canvas.height), 1, 1).data[0]!,
    choose: (s: string, value: string) => {
      const n = $<HTMLSelectElement>(s);
      n.value = value;
      for (const t of ['input', 'change']) n.dispatchEvent(new Event(t, { bubbles: true }));
    },
    click: async (s: string) => {
      $<HTMLButtonElement>(s).click();
      await el.whenRendered();
    },
    /** Selects a rectangle of the brush mask being edited. */
    rect: async (tool: string, from: [number, number], to: [number, number]) => {
      $<HTMLButtonElement>(tool).click();
      await el.whenRendered();
      const svg = $<SVGSVGElement>('.mask-overlay');
      const g = press(svg, ...at(svg, ...from));
      g.move(...at(svg, ...to));
      g.up();
      await el.whenRendered();
    },
  };
};
afterEach(() => document.body.replaceChildren());

const offered = (e: Awaited<ReturnType<typeof make>>) => [...e.$('#add').querySelectorAll('option')].map((o) => o.value);

describe('images by name', () => {
  const doc = [{ filter: 'patch', params: { patch: { ref: 'fill:1' } } }];

  it('the page gives them before the document that names them; a name keeps its image', async () => {
    const e = await make();
    expect(() => (e.el.document = { version: 2, steps: doc })).toThrow(/unknown image "fill:1"/);
    const image = flat(1);
    e.el.addImage('fill:1', image);
    e.el.addImage('fill:1', image);
    expect(() => e.el.addImage('fill:1', flat(1))).toThrow(/another image/);
    e.el.document = { version: 2, steps: doc };
    await e.el.whenRendered();
    expect(e.pixel(0.1, 0.5)).toBe(255);
    expect(e.steps()).toEqual(doc);
    expect(e.el.images).toEqual({ 'fill:1': image });
    let blob: Blob | undefined;
    e.el.addEventListener('export', (ev) => (blob = (ev as CustomEvent).detail.blob));
    await e.click('#export');
    const bitmap = await createImageBitmap(blob!);
    const g = new OffscreenCanvas(60, 40).getContext('2d')!;
    g.drawImage(bitmap, 0, 0);
    expect(g.getImageData(5, 5, 1, 1).data[0]).toBe(255);
  });
});

describe('removing an object', () => {
  it('is offered once the page has a way; fills the masked area of the original, first of the steps, as one undo step', async () => {
    const e = await make([{ filter: 'invert', params: {} }]);
    expect(offered(e)).not.toContain('patch');
    const asked: { size: number[]; hole: number; value: number }[] = [];
    e.el.fillArea = async ({ image, hole }) => {
      asked.push({ size: [image.width, image.height, hole.width, hole.height], hole: hole.data.reduce((a, b) => a + b, 0), value: image.data[0]! });
      return { filled: flat(1), hole: { ...hole, data: hole.data.map((v, i) => (i % 60 < 30 ? 1 : v)) } }; // grown to the whole left half
    };
    expect(offered(e)).toContain('patch');
    e.choose('#add', 'patch');
    await e.el.whenRendered();
    expect(e.steps().map((s) => [s.filter, s.mask?.kind])).toEqual([['patch', 'raster'], ['invert', undefined]]);
    await e.click('#s2-fill-area'); // nothing selected yet
    expect(asked).toEqual([]);
    expect(e.$('[part=status]').textContent).toBe(DEFAULT_STRINGS.fillNothing);

    await e.rect('#m2-tool-rect', [0.1, 0.25], [0.3, 0.75]);
    await e.click('#s2-fill-area');
    expect(asked).toEqual([{ size: [60, 40, 60, 40], hole: 12 * 20, value: expect.closeTo(0.0212, 3) }]); // not inverted
    const { ref } = e.steps()[0]!.params.patch as { ref: string };
    expect(ref).toMatch(/^fill:[0-9a-f]{8}$/);
    expect(Object.keys(e.el.images)).toEqual([ref]);
    expect([e.pixel(0.2, 0.5), e.pixel(0.02, 0.02), e.pixel(0.9, 0.5)]).toEqual([0, 0, expect.any(Number)]); // white, inverted; the page's hole is the mask
    expect(e.pixel(0.9, 0.5)).toBeGreaterThan(50);
    await e.click('#undo');
    expect(e.steps()[0]!.params).toEqual({});
    expect(e.steps()[0]!.mask?.kind).toBe('raster');
    await e.click('#redo');
    expect(e.steps()[0]!.params).toEqual({ patch: { ref } });

    e.el.fillArea = async () => { throw new Error('no model'); };
    await e.click('#s2-fill-area');
    expect(e.$('[part=status]').textContent).toMatch(/no model/);
    e.el.fillArea = undefined;
    expect(offered(e)).not.toContain('patch');
    expect(e.has('#s2-fill-area')).toBe(false);
  });

  it('an inverted mask is filled where it acts, once however often the button is pressed', async () => {
    const holes: number[] = [];
    const e = await make([], (el) => (el.fillArea = async ({ hole }) => (holes.push(hole.data.reduce((a, b) => a + b, 0)), { filled: flat(1) })));
    e.choose('#add', 'patch');
    await e.rect('#m1-tool-rect', [0, 0], [0.75, 1]);
    e.$('#m1-invert').click();
    e.$('#s1-fill-area').click();
    e.$('#s1-fill-area').click();
    await e.el.whenRendered();
    expect(holes).toEqual([15 * 40]);
    expect([e.pixel(0.9, 0.5), e.pixel(0.1, 0.5)]).toEqual([255, 40]);
    await e.click('#s1-fill-area'); // but again later, if asked
    expect(holes).toEqual([600, 600]);
  });

  it('a fill that ends after the mask changed, or in another document, is dropped', async () => {
    let answer = () => {};
    const asked = async () => {
      while (!waiting) await new Promise((r) => setTimeout(r, 5));
      waiting = false;
    };
    let waiting = false;
    const e = await make([], (el) => {
      el.fillArea = ({ hole }) => new Promise((done) => {
        waiting = true;
        answer = () => done({ filled: flat(1), hole });
      });
    });
    e.choose('#add', 'patch');
    await e.rect('#m1-tool-rect', [0.1, 0.25], [0.3, 0.75]);
    e.$('#s1-fill-area').click();
    await asked();
    e.$('#m1-clear').click();
    answer();
    await e.el.whenRendered();
    expect(e.steps()[0]!.params).toEqual({});
    await e.rect('#m1-tool-rect', [0.1, 0.25], [0.3, 0.75]);
    e.$('#s1-fill-area').click();
    await asked();
    e.el.document = e.el.document; // the same steps, another edition
    answer();
    await e.el.whenRendered();
    expect(e.steps()[0]!.params).toEqual({});
    expect(e.el.images).toEqual({});
  });
});

describe('depth for the lens blur', () => {
  /** Near on the left, far on the right. */
  const depth = createImage(4, 1, Float32Array.from([0.9, 0.9, 0.9, 1, 0.9, 0.9, 0.9, 1, 0.2, 0.2, 0.2, 1, 0.2, 0.2, 0.2, 1]));

  it('is offered once the page has a way; the focus is picked on the picture', async () => {
    const e = await make();
    expect(offered(e)).not.toContain('lensBlur');
    let size: number[] = [];
    e.el.estimateDepth = async ({ image }) => ((size = [image.width, image.height]), depth);
    e.choose('#add', 'lensBlur');
    expect(e.$<HTMLButtonElement>('#s1-pick-focus').disabled).toBe(true);
    await e.click('#s1-estimate-depth');
    expect(size).toEqual([60, 40]);
    const { ref } = e.steps()[0]!.params.depth as { ref: string };
    expect(e.el.images).toEqual({ [ref]: depth });
    expect(ref).toMatch(/^depth:/);
    const stage = e.$('[part=stage]');
    const click = (u: number, v: number) => press(stage, ...at(stage, u, v)).up();
    click(0.1, 0.5);
    expect(e.steps()[0]!.params).not.toHaveProperty('focus'); // not asked for
    await e.click('#s1-pick-focus');
    expect(e.$('#s1-pick-focus').getAttribute('aria-pressed')).toBe('true');
    click(0.1, 0.5);
    await e.el.whenRendered();
    expect(e.steps()[0]!.params.focus).toBe(0.9);
    expect(e.$('#s1-pick-focus').getAttribute('aria-pressed')).toBe('false');
    click(0.9, 0.5);
    expect(e.steps()[0]!.params.focus).toBe(0.9); // one click only
    await e.click('#undo');
    expect(e.steps()[0]!.params).toEqual({ depth: { ref } });
    // Nothing else answers the click, not even the line of the split view under it.
    await e.click('#split');
    await e.click('#s1-pick-focus');
    const line = press(e.$('#split-line'), ...at(stage, 0.5, 0.5));
    line.move(...at(stage, 0.9, 0.5));
    line.up();
    expect(e.$('#split-line').getAttribute('aria-valuenow')).toBe('50');
    expect(e.steps()[0]!.params).toHaveProperty('focus');
    // One thing at a time on the picture.
    e.choose('#m1-kind', 'radial');
    await e.click('#s1-pick-focus');
    expect(e.$('#m1-edit').getAttribute('aria-pressed')).toBe('false');
    await e.click('#m1-edit');
    expect(e.$('#s1-pick-focus').getAttribute('aria-pressed')).toBe('false');
    // Escape, or the button again, gives up.
    await e.click('#s1-pick-focus');
    e.$('#s1-pick-focus').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }));
    expect(e.$('#s1-pick-focus').getAttribute('aria-pressed')).toBe('false');
  });
});

describe('the buttons', () => {
  it('hold their texts, with every tool offered', async () => {
    const e = await make([], (el) => {
      el.selectObject = async () => undefined;
      el.fillArea = async ({ image }) => ({ filled: image });
      el.estimateDepth = async ({ image }) => image;
    });
    e.choose('#add', 'patch');
    e.choose('#add', 'lensBlur');
    for (const d of e.el.shadowRoot!.querySelectorAll('details')) d.open = true;
    await page.viewport(1300, 900); // the panel beside the picture, at its narrowest
    const cut = [...e.el.shadowRoot!.querySelectorAll('button')].filter((b) => b.scrollWidth > b.clientWidth).map((b) => b.textContent);
    expect(e.has('#m1-tool-object')).toBe(true);
    expect(cut).toEqual([]);
  });
});

describe('a result that comes too late', () => {
  it('is dropped when the framing, the picture or the document is another by then', async () => {
    let answer: (() => void) | undefined;
    const e = await make([{ filter: 'lensBlur', params: {} }], (el) => {
      el.estimateDepth = ({ image }) => new Promise((done) => (answer = () => done(image)));
    });
    const start = async () => {
      answer = undefined;
      e.$('#s1-estimate-depth').click();
      while (!answer) await new Promise((r) => setTimeout(r, 5));
    };
    const late: [string, () => void][] = [
      ['another document', () => (e.el.document = { version: 2, steps: [{ filter: 'lensBlur', params: { radius: 3 } }] })],
      ['turned', () => e.$('#g-left').click()],
      ['another picture', () => (e.el.image = picture(60, 40))],
    ];
    for (const [what, change] of late) {
      await start();
      change();
      await new Promise((r) => setTimeout(r, 50)); // the picture loads
      answer!();
      await e.el.whenRendered();
      expect(e.steps()[0]!.params, what).not.toHaveProperty('depth');
    }
    await e.click('#split'); // a click waiting for its focus belongs to the document it was asked in
    await start();
    answer!();
    await e.el.whenRendered();
    await e.click('#s1-pick-focus');
    e.el.document = e.el.document;
    expect(e.$('#s1-pick-focus').getAttribute('aria-pressed')).toBe('false');
  });
});

describe('the shared selection', () => {
  it('is drawn once, chosen by steps in their mask menu, and follows its edits in all of them', async () => {
    const e = await make([{ filter: 'invert', params: {} }, { filter: 'exposure', params: { ev: 1 } }]);
    const options = (s: string) => [...e.$<HTMLSelectElement>(s).options].map((o) => o.value);
    expect(options('#m1-kind')).not.toContain('selection');
    expect(options('#m0-kind')).not.toContain('selection');
    e.choose('#m0-kind', 'brush');
    await e.rect('#m0-tool-rect', [0, 0], [0.5, 1]);
    expect(e.steps().map((s) => s.mask)).toEqual([undefined, undefined]);
    e.choose('#m1-kind', 'radial');
    expect(e.$('.mask-overlay').querySelector('.mask-handle')).not.toBeNull();
    e.choose('#m1-kind', 'selection'); // its own mask waits, and leaves the picture
    await e.el.whenRendered();
    expect(e.$('.mask-overlay').querySelector('.mask-handle')).toBeNull();
    e.choose('#m2-kind', 'selection');
    await e.el.whenRendered();
    const [a, b] = e.steps().map((s) => s.mask!);
    expect(a!.kind).toBe('raster');
    expect(a).toEqual(b);
    const right = e.pixel(0.9, 0.5);
    expect(right).toBe(160);
    await e.click('#m2-edit-selection'); // a way to it from a step
    await e.rect('#m0-tool-rect', [0.5, 0], [1, 1]);
    expect(e.steps()[0]!.mask!.data).not.toBe(a!.data);
    expect(e.steps()[1]!.mask).toEqual(e.steps()[0]!.mask);
    expect(e.pixel(0.9, 0.5)).not.toBe(right);
    await e.click('#undo');
    expect(e.steps()[1]!.mask).toEqual(a);
    e.choose('#m2-kind', 'none');
    expect(e.steps().map((s) => s.mask?.kind)).toEqual(['raster', undefined]);
  });

  it('a document that repeats a mask opens with it shared; a step with its own area has no such choice', async () => {
    const mask = { kind: 'radial', center: [0.5, 0.5], radius: [0.2, 0.2], feather: 0 };
    const e = await make([{ filter: 'invert', params: {}, mask }, { filter: 'exposure', params: { ev: 1 }, mask }, { filter: 'inpaint', params: {}, mask }]);
    expect(e.$<HTMLSelectElement>('#m1-kind').value).toBe('selection');
    expect(e.$<HTMLSelectElement>('#m0-kind').value).toBe('radial');
    expect([...e.$<HTMLSelectElement>('#m3-kind').options].map((o) => o.value)).not.toContain('selection');
    expect(e.steps().map((s) => s.mask)).toEqual([mask, mask, mask].map((m) => expect.objectContaining(m)));
  });
});
