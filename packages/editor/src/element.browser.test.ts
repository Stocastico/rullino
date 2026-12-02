import { afterEach, describe, expect, it } from 'vitest';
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
});
