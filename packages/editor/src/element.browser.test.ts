import type { LinearImage } from '@rullino/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineRullinoEditor, type RullinoEditor } from './element';

defineRullinoEditor();

const picture = (w = 40, h = 30) => {
  const img = new ImageData(w, h);
  for (let i = 0; i < w * h; i++) img.data.set([60 + (i % w) * 3, 100, 140, 255], i * 4);
  return img;
};
const make = async () => {
  const el = document.createElement('rullino-editor') as RullinoEditor;
  document.body.append(el);
  el.image = picture();
  await el.whenRendered();
  return el;
};
const mean = (el: RullinoEditor) => {
  const c = el.shadowRoot!.querySelector<HTMLCanvasElement>('canvas[part~="preview"]')!;
  const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
  let s = 0;
  for (let i = 0; i < d.length; i += 4) s += d[i]!;
  return s / (d.length / 4);
};
afterEach(() => document.body.replaceChildren());

describe('<rullino-editor>', () => {
  it('is defined once, draws the picture and starts with an empty document', async () => {
    expect(customElements.get('rullino-editor')).toBeDefined();
    defineRullinoEditor(); // a second call is harmless
    const el = await make();
    expect(el.document).toMatchObject({ version: 3 });
    const c = el.shadowRoot!.querySelector<HTMLCanvasElement>('canvas[part~="preview"]')!;
    expect([c.width, c.height]).toEqual([40, 30]);
  });

  it('adding a step from the menu shows its controls, and moving a slider re-renders and fires `change` with the document', async () => {
    const el = await make();
    const before = mean(el);
    const events: unknown[] = [];
    el.addEventListener('change', (e) => events.push((e as CustomEvent).detail.document));
    const menu = el.shadowRoot!.querySelector<HTMLSelectElement>('select[part~="add"]')!;
    menu.value = 'exposure';
    menu.dispatchEvent(new Event('change', { bubbles: true }));
    await el.whenRendered(); // the step is on screen and drawn before the slider moves
    const slider = el.shadowRoot!.querySelector<HTMLInputElement>('input[type=range][name=ev]')!;
    expect(slider.labels?.[0]?.textContent).toContain('EV');
    slider.value = '1';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    await el.whenRendered();
    expect(mean(el)).toBeGreaterThan(before + 10);
    const last = events.at(-1) as { nodes: { steps: { filter: string; params: { ev: number } }[] }[] };
    expect(last.nodes[0]!.steps).toEqual([{ filter: 'exposure', params: { ev: 1 } }]);
  });

  it('uploads the picture once, not at every edit, and shows a new one when it changes', async () => {
    const upload = vi.spyOn(GPUQueue.prototype, 'writeTexture');
    const el = await make();
    const pictures = () => upload.mock.calls.filter(([, , , size]) => (size as GPUExtent3DDict).width === 40 && (size as GPUExtent3DDict).height === 30).length;
    expect(pictures()).toBe(1);
    const shown: number[] = [];
    for (const ev of [0.5, 1]) {
      el.document = { version: 2, steps: [{ filter: 'exposure', params: { ev } }] };
      await el.whenRendered();
      shown.push(mean(el));
    }
    expect(shown[1]).toBeGreaterThan(shown[0]!);
    expect(pictures()).toBe(1);
    el.image = new ImageData(40, 30); // empty: black
    await el.whenRendered();
    expect(mean(el)).toBe(0);
    // Taken out of the page and put back: a new renderer, and the picture is there.
    el.image = picture();
    await el.whenRendered();
    const before = mean(el);
    el.remove();
    await el.whenRendered();
    await new Promise((r) => setTimeout(r, 50));
    document.body.append(el);
    el.document = { version: 2, steps: [] };
    await el.whenRendered();
    expect(mean(el)).toBeGreaterThan(0);
    expect(mean(el)).toBeLessThan(before);
    upload.mockRestore();
  });

  it('the film strip gives back the textures of each round of frames', async () => {
    const el = await make();
    el.setAttribute('film-strip', '');
    const show = async (ev: number) => {
      el.document = { version: 2, steps: [{ filter: 'exposure', params: { ev } }, { filter: 'gaussianBlur', params: {} }] };
      await el.whenRendered();
    };
    for (const ev of [0.1, 0.2, 0.3]) await show(ev);
    const made = vi.spyOn(GPUDevice.prototype, 'createTexture');
    for (const ev of [0.4, 0.5, 0.6]) await show(ev);
    expect(made.mock.calls.filter(([d]) => d.format === 'rgba16float')).toHaveLength(0);
    made.mockRestore();
  });

  it('takes a document through the property, shows it, and refuses a bad one without losing the current edit', async () => {
    const el = await make();
    el.document = { version: 2, steps: [{ filter: 'exposure', params: { ev: 0.5 } }] };
    await el.whenRendered();
    expect(el.shadowRoot!.querySelector<HTMLInputElement>('input[name=ev]')!.value).toBe('0.5');
    expect(() => { el.document = { version: 2, steps: [{ filter: 'nope', params: {} }] }; }).toThrow(/unknown filter/);
    expect(el.shadowRoot!.querySelector<HTMLInputElement>('input[name=ev]')!.value).toBe('0.5');
  });

  it('removes a step with its button and exports an encoded blob', async () => {
    const el = await make();
    el.document = { version: 2, steps: [{ filter: 'invert', params: {} }] };
    await el.whenRendered();
    el.shadowRoot!.querySelector<HTMLButtonElement>('button[part~="remove"]')!.click();
    expect((el.document as { nodes: { steps: unknown[] }[] }).nodes[0]!.steps).toEqual([]);
    const exported = new Promise<Blob>((res) => el.addEventListener('export', (e) => res((e as CustomEvent).detail.blob), { once: true }));
    el.shadowRoot!.querySelector<HTMLButtonElement>('button[part~="export"]')!.click();
    const blob = await exported;
    expect(blob.type).toBe('image/png');
    expect(blob.size).toBeGreaterThan(50);
  });

  it('strings can be replaced for another language, and the controls are labelled for assistive technology', async () => {
    const el = await make();
    el.strings = { addEffect: 'Aggiungi un effetto', export: 'Esporta' };
    await el.whenRendered();
    expect(el.shadowRoot!.querySelector('select[part~="add"]')!.getAttribute('aria-label')).toBe('Aggiungi un effetto');
    expect(el.shadowRoot!.querySelector('button[part~="export"]')!.textContent).toBe('Esporta');
    expect(el.shadowRoot!.querySelector('[aria-live]')).not.toBeNull();
  });

  it('the filters are translated too: names, params, options, groups and categories, English where a text is missing', async () => {
    const el = await make();
    el.strings = {
      categories: { adjust: 'Regolazioni' },
      filters: {
        grayscale: { label: 'Scala di grigi', params: { method: { label: 'Metodo', description: 'Come', options: { luminance: 'Luminanza' } } } },
        colorGrading: { groups: { Shadows: 'Ombre' } },
        curves: { params: { red: { label: 'Rosso' } } },
      },
    };
    el.document = { version: 2, steps: [{ filter: 'grayscale', params: {} }, { filter: 'colorGrading', params: {} }, { filter: 'curves', params: {} }] };
    await el.whenRendered();
    const root = el.shadowRoot!;
    expect(root.querySelector('li[part~=step] strong')!.textContent).toBe('Scala di grigi');
    expect(root.querySelector('#s1-remove')!.getAttribute('aria-label')).toBe('Remove: Scala di grigi');
    const method = root.querySelector<HTMLSelectElement>('select[name=method]')!;
    expect([method.labels[0]!.textContent, method.labels[0]!.title, method.options[0]!.textContent]).toEqual(['Metodo', 'Come', 'Luminanza']);
    expect(root.querySelector('input[name=amount]')!.previousElementSibling!.textContent).toBe('Amount');
    expect(root.querySelector('#d-2-Shadows')!.textContent).toBe('Ombre');
    expect(root.querySelector('#s3-tab-red')!.textContent).toBe('Rosso');
    expect(root.querySelector('#add option[value=grayscale]')!.textContent).toBe('Scala di grigi');
    expect(root.querySelector('#add option[value=invert]')!.textContent).toBe('Invert');
    expect([...root.querySelectorAll<HTMLOptGroupElement>('#add optgroup')].map((g) => g.label).sort()).toEqual(['Classic', 'Look', 'Regolazioni', 'Stylize']);
  });

  it('shows switches and menus too, and a change in either lands in the document and re-renders', async () => {
    const el = await make();
    el.document = { version: 2, steps: [{ filter: 'grayscale', params: {} }, { filter: 'adaptiveThreshold', params: {} }] };
    await el.whenRendered();
    const method = el.shadowRoot!.querySelector<HTMLSelectElement>('select[name=method]')!;
    method.value = 'max';
    method.dispatchEvent(new Event('change', { bubbles: true }));
    const invert = el.shadowRoot!.querySelector<HTMLInputElement>('input[type=checkbox][name=invert]')!;
    invert.checked = true;
    invert.dispatchEvent(new Event('change', { bubbles: true }));
    await el.whenRendered();
    const steps = (el.document as { nodes: { steps: { filter: string; params: Record<string, unknown> }[] }[] }).nodes[0]!.steps;
    expect(steps).toEqual([{ filter: 'grayscale', params: { method: 'max' } }, { filter: 'adaptiveThreshold', params: { invert: true } }]);
  });

  it('switches a step off, moves it, and keeps the order in the document', async () => {
    const el = await make();
    el.document = { version: 2, steps: [{ filter: 'exposure', params: {} }, { filter: 'invert', params: {} }] };
    await el.whenRendered();
    const checks = el.shadowRoot!.querySelectorAll<HTMLInputElement>('li[part~="step"] .step-header input[type=checkbox]');
    checks[0]!.checked = false;
    checks[0]!.dispatchEvent(new Event('change', { bubbles: true }));
    const down = el.shadowRoot!.querySelectorAll<HTMLButtonElement>('button[part~="move"]');
    down[1]!.click(); // first step: move down
    const steps = (el.document as { nodes: { steps: { filter: string; enabled?: boolean }[] }[] }).nodes[0]!.steps;
    expect(steps.map((s) => [s.filter, s.enabled])).toEqual([['invert', undefined], ['exposure', false]]);
    el.shadowRoot!.querySelectorAll<HTMLButtonElement>('button[part~="move"]')[2]!.click(); // second step: move up again
    expect((el.document as { nodes: { steps: { filter: string }[] }[] }).nodes[0]!.steps.map((s) => s.filter)).toEqual(['exposure', 'invert']);
  });

  it('takes a Blob or an ImageBitmap, and a large picture is previewed smaller while the export stays whole', async () => {
    const el = document.createElement('rullino-editor') as RullinoEditor;
    document.body.append(el);
    const canvas = new OffscreenCanvas(2000, 500);
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#668';
    g.fillRect(0, 0, 2000, 500);
    el.image = await canvas.convertToBlob({ type: 'image/png' });
    await el.whenRendered();
    const c = el.shadowRoot!.querySelector<HTMLCanvasElement>('canvas[part~="preview"]')!;
    expect([c.width, c.height]).toEqual([960, 240]);
    const exported = new Promise<Blob>((res) => el.addEventListener('export', (e) => res((e as CustomEvent).detail.blob), { once: true }));
    el.shadowRoot!.querySelector<HTMLButtonElement>('button[part~="export"]')!.click();
    const bitmap = await createImageBitmap(await exported);
    expect([bitmap.width, bitmap.height]).toEqual([2000, 500]);
    el.image = await createImageBitmap(picture());
    await el.whenRendered();
    expect([c.width, c.height]).toEqual([40, 30]);
  });

  it('loads the picture named by the src attribute, and says so when it cannot', async () => {
    const blob = await (async () => {
      const c = new OffscreenCanvas(20, 10);
      c.getContext('2d')!.fillRect(0, 0, 20, 10);
      return c.convertToBlob({ type: 'image/png' });
    })();
    const url = URL.createObjectURL(blob);
    const el = document.createElement('rullino-editor') as RullinoEditor;
    el.setAttribute('src', url);
    document.body.append(el);
    await el.whenRendered();
    expect(el.shadowRoot!.querySelector<HTMLCanvasElement>('canvas[part~="preview"]')!.width).toBe(20);
    const bad = document.createElement('rullino-editor') as RullinoEditor;
    bad.setAttribute('src', 'data:text/plain,not an image');
    document.body.append(bad);
    await bad.whenRendered();
    expect(bad.shadowRoot!.querySelector('[part~="status"]')!.textContent).toMatch(/Could not render/);
  });

  it('export does nothing without a picture, and addStep() from code is an edit like any other', async () => {
    const el = document.createElement('rullino-editor') as RullinoEditor;
    document.body.append(el);
    let exports = 0;
    el.addEventListener('export', () => exports++);
    el.shadowRoot!.querySelector<HTMLButtonElement>('button[part~="export"]')!.click();
    const changes: unknown[] = [];
    el.addEventListener('change', (e) => changes.push((e as CustomEvent).detail.document));
    el.addStep('contrast');
    await el.whenRendered();
    expect(exports).toBe(0);
    expect(changes).toHaveLength(1);
  });
});

describe('what the page sets before the element is defined', () => {
  it('reaches it once it is, and its picture wins over src', async () => {
    const tag = 'rullino-editor-late';
    const el = document.createElement(tag) as RullinoEditor;
    const fill = async ({ image }: { image: LinearImage }) => ({ filled: image });
    const image = new ImageData(new Uint8ClampedArray(30 * 20 * 4).fill(100), 30, 20);
    const doc = { version: 2, steps: [{ filter: 'invert', params: {} }] };
    Object.assign(el, { document: doc, fillArea: fill, strings: { export: 'Esporta' }, image });
    el.setAttribute('src', 'data:image/svg+xml,broken');
    document.body.append(el);
    defineRullinoEditor(tag);
    await el.whenRendered();
    expect(el.fillArea).toBe(fill);
    expect(el.strings.export).toBe('Esporta');
    expect((el.document as { nodes: { steps: unknown[] }[] }).nodes[0]!.steps).toEqual(doc.steps);
    expect(el.shadowRoot!.querySelector('canvas')!.width).toBe(30);
    expect(el.shadowRoot!.querySelector('[part=status]')!.textContent).toBe('Ready');
    el.document = { version: 2, steps: [] }; // a setter again, not a plain property
    expect((el.document as { version: number }).version).toBe(3);
    el.remove();
  });
});
