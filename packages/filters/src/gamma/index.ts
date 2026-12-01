import { defineFilter } from '@rullino/core';
import { mapChannels } from '../fast';

const pow = (x: number, e: number) => Math.sign(x) * Math.abs(x) ** e;

/** Classic per-channel gamma on straight linear colour: x' = x^(1/gamma), sign-mirrored. */
export const gamma = defineFilter({
  id: 'gamma',
  label: 'Gamma',
  description: 'Brightens or darkens the midtones without moving pure black or pure white.',
  tryThis: 'Drag it below 1 to darken the middle and above 1 to lighten it, and watch the ends stay put.',
  preview: { gamma: 2 },
  category: 'adjust',
  kind: 'pointwise',
  alpha: 'straight',
  params: {
    gamma: { type: 'float', min: 0.2, max: 5, step: 0.01, default: 1, label: 'Gamma', description: 'Above 1 lightens the midtones, below 1 darkens them; 1 changes nothing.' },
  },
  wgsl: /* wgsl */ `
fn apply(c: vec4f, p: Params) -> vec4f {
  return vec4f(sign(c.rgb) * pow(abs(c.rgb), vec3f(1.0 / p.gamma)), c.a);
}`,
  pixel: ([r, g, b, a], p) => {
    const e = 1 / p.gamma;
    return [pow(r, e), pow(g, e), pow(b, e), a];
  },
  fast: (src, p) => {
    const e = 1 / p.gamma;
    const f = (v: number) => pow(v, e);
    return mapChannels(src, f, f, f);
  },
  tolerance: { abs: 1e-4, rel: 2e-3 },
});
