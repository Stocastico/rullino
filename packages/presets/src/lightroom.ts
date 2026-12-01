import { serializeChain, type CurvePoints, type EditDocument, type Step } from '@rullino/core';
import { blackPoint, colorGrading, colorMixer, contrast, curves, exposure, grain, grayscale, levels, saturation, shadowsHighlights, unsharpMask, vibrance, vignette, whiteBalance } from '@rullino/filters';

// Importing Lightroom / Camera Raw presets (#198): an `.xmp` whose `crs:` settings (the camera raw
// settings namespace) are read and mapped onto our filters. The mapping is an approximation of
// Adobe's rendering, which is not public: every setting that has an effect is reported as mapped
// (the numbers mean the same), approximated (the same idea, scaled by hand) or dropped (nothing
// here does it), so nobody has to guess what a conversion lost.

const CRS = 'http://ns.adobe.com/camera-raw-settings/1.0/';

export interface PresetImportItem {
  /** The Camera Raw setting, without its prefix (`Exposure2012`). */
  readonly setting: string;
  /** Its value as written in the file. */
  readonly value: string;
  readonly status: 'mapped' | 'approximated' | 'dropped';
  /** Where it went (`exposure.ev`), when it went somewhere. */
  readonly to?: string;
  /** Why it was approximated or dropped. */
  readonly note?: string;
}

export interface PresetImport {
  /** The preset's name, when the file has one. */
  readonly name?: string;
  readonly steps: Step[];
  /** `steps` as an edit document, ready to save or render. */
  readonly edit: EditDocument;
  readonly report: PresetImportItem[];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round = (v: number) => Number(v.toFixed(6));

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const unescapeXml = (s: string) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** HSV with full saturation and value to sRGB: the direction the colour grading filter reads. */
function hueColour(hue: number): [number, number, number] {
  const h = ((hue % 360) + 360) % 360 / 60;
  const x = 1 - Math.abs((h % 2) - 1);
  const [r, g, b] = h < 1 ? [1, x, 0] : h < 2 ? [x, 1, 0] : h < 3 ? [0, 1, x] : h < 4 ? [0, x, 1] : h < 5 ? [x, 0, 1] : [1, 0, x];
  return [round(r), round(g), round(b)];
}

const BANDS = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'] as const;

/** Settings that change the picture and that nothing here can do. */
const DROPPED: Readonly<Record<string, string>> = {
  Texture: 'no texture filter',
  Dehaze: 'no dehaze filter yet',
  Sharpness: 'sharpening depends on the camera and the photo',
  LuminanceSmoothing: 'no noise reduction filter yet',
  ColorNoiseReduction: 'no noise reduction filter yet',
  ParametricShadows: 'parametric tone curve: not supported',
  ParametricDarks: 'parametric tone curve: not supported',
  ParametricLights: 'parametric tone curve: not supported',
  ParametricHighlights: 'parametric tone curve: not supported',
  GrainFrequency: 'grain roughness has no equivalent',
  PostCropVignetteHighlightContrast: 'no highlight priority in the vignette',
  LensProfileEnable: 'lens corrections are not supported yet',
  AutoLateralCA: 'lens corrections are not supported yet',
  Defringe: 'no defringe filter',
  ColorGradeGlobalHue: 'a global colour grade has no equivalent',
  ColorGradeGlobalSat: 'a global colour grade has no equivalent',
  ColorGradeShadowLum: 'colour grading keeps lightness',
  ColorGradeMidtoneLum: 'colour grading keeps lightness',
  ColorGradeHighlightLum: 'colour grading keeps lightness',
  ColorGradeBlending: 'colour grading ranges have a fixed overlap',
};

/** Elements (not attributes) that hold local adjustments and embedded looks. */
const DROPPED_ELEMENTS: Readonly<Record<string, string>> = {
  MaskGroupBasedCorrections: 'local adjustments are not supported',
  GradientBasedCorrections: 'local adjustments are not supported',
  CircularGradientBasedCorrections: 'local adjustments are not supported',
  PaintBasedCorrections: 'local adjustments are not supported',
  Look: 'an embedded look (profile or LUT) is not supported',
  ToneMapStrength: 'tone mapping of the profile is not supported',
};

/**
 * Reads a Lightroom or Camera Raw preset (`.xmp`) into steps, an edit document and a report of what
 * was mapped, approximated or dropped. Settings at zero (or at their default) are skipped; metadata
 * such as the process version or the preset's type are ignored. Throws on text that is not an XMP
 * packet with camera raw settings.
 */
export function importLightroomPreset(xmp: string): PresetImport {
  if (!/<[\w:.-]*xmpmeta|<[\w:.-]*Description/i.test(xmp)) throw new SyntaxError('not a Lightroom preset: no XMP packet found');
  const prefix = new RegExp(`xmlns:([\\w.-]+)\\s*=\\s*["']${escapeRe(CRS)}["']`).exec(xmp)?.[1];
  if (prefix === undefined) throw new SyntaxError(`not a Lightroom preset: the camera-raw-settings namespace (${CRS}) is missing`);

  const attrs = new Map<string, string>();
  const attrRe = new RegExp(`\\b${escapeRe(prefix)}:([\\w.-]+)\\s*=\\s*"([^"]*)"|\\b${escapeRe(prefix)}:([\\w.-]+)\\s*=\\s*'([^']*)'`, 'g');
  for (const m of xmp.matchAll(attrRe)) attrs.set(m[1] ?? m[3]!, unescapeXml(m[2] ?? m[4]!));

  const elementText = (name: string) => new RegExp(`<${escapeRe(prefix)}:${escapeRe(name)}\\b[^>]*>([\\s\\S]*?)</${escapeRe(prefix)}:${escapeRe(name)}>`).exec(xmp)?.[1];
  const nameText = elementText('Name');
  const name = nameText === undefined ? undefined : unescapeXml(/<[\w:.-]*li\b[^>]*>([\s\S]*?)<\/[\w:.-]*li>/.exec(nameText)?.[1] ?? nameText.replace(/<[^>]*>/g, '')).trim() || undefined;

  const report: PresetImportItem[] = [];
  const log = (setting: string, status: PresetImportItem['status'], to?: string, note?: string) =>
    report.push({ setting, value: attrs.get(setting) ?? '', status, ...(to !== undefined ? { to } : {}), ...(note !== undefined ? { note } : {}) });
  /** The numeric value of a setting, when present and not zero. */
  const num = (key: string): number | undefined => {
    const v = Number(attrs.get(key));
    return attrs.has(key) && Number.isFinite(v) && v !== 0 ? v : undefined;
  };

  const steps: Step[] = [];
  const set = (filter: Step['filter'], params: Record<string, unknown>) => {
    const step = steps.find((s) => s.filter === filter);
    if (step) Object.assign(step.params!, params);
    else steps.push({ filter, params });
  };

  // White balance. A small number is Lightroom's relative slider; Kelvin depends on the photo.
  const temp = num('Temperature');
  if (temp !== undefined) {
    if (Math.abs(temp) <= 100) {
      set(whiteBalance, { temperature: round(clamp(temp / 100, -1, 1)) });
      log('Temperature', 'approximated', 'whiteBalance.temperature', 'a relative temperature scaled by hand');
    } else log('Temperature', 'dropped', undefined, 'an absolute temperature in Kelvin needs the photo\'s own white balance');
  }
  const tint = num('Tint');
  if (tint !== undefined) {
    set(whiteBalance, { tint: round(clamp(tint / 150, -1, 1)) });
    log('Tint', 'approximated', 'whiteBalance.tint', 'Tint (±150) scaled by hand');
  }

  // Basic panel.
  const ev = num('Exposure2012') ?? num('Exposure');
  if (ev !== undefined) {
    set(exposure, { ev: clamp(ev, -5, 5) });
    log(attrs.has('Exposure2012') ? 'Exposure2012' : 'Exposure', 'mapped', 'exposure.ev', 'stops of exposure; Adobe also rolls the highlights off, which this does not');
  }
  const linearAmount = (key: string, filter: Step['filter'], field: string, id: string) => {
    const v = num(key);
    if (v === undefined) return;
    set(filter, { [field]: round(clamp(v / 100, -1, 1)) });
    log(key, 'approximated', `${id}.${field}`, 'the same idea, scaled by hand');
  };
  linearAmount('Contrast2012', contrast, 'amount', 'contrast');
  linearAmount('Highlights2012', shadowsHighlights, 'highlights', 'shadowsHighlights');
  linearAmount('Shadows2012', shadowsHighlights, 'shadows', 'shadowsHighlights');
  const whites = num('Whites2012');
  if (whites !== undefined) {
    if (whites > 0) set(levels, { inWhite: round(clamp(1 - 0.15 * (whites / 100), 0.5, 1)) });
    else set(levels, { outWhite: round(clamp(1 + 0.15 * (whites / 100), 0.5, 1)) });
    log('Whites2012', 'approximated', whites > 0 ? 'levels.inWhite' : 'levels.outWhite', 'moves the white point by up to 15%');
  }
  const blacks = num('Blacks2012');
  if (blacks !== undefined) {
    set(blackPoint, { amount: round(clamp(-0.1 * (blacks / 100), -0.2, 0.2)) });
    log('Blacks2012', 'approximated', 'blackPoint.amount', 'Lightroom lifts the blacks with a positive value, the filter crushes them: sign flipped and scaled');
  }
  const clarity = num('Clarity2012') ?? num('Clarity');
  if (clarity !== undefined) {
    const key = attrs.has('Clarity2012') ? 'Clarity2012' : 'Clarity';
    if (clarity > 0) {
      set(unsharpMask, { amount: round(clamp(0.6 * (clarity / 100), 0, 5)), sigma: 20 });
      log(key, 'approximated', 'unsharpMask', 'a broad unsharp mask (σ 20 px) stands in for clarity');
    } else log(key, 'dropped', undefined, 'negative clarity (softening) has no equivalent');
  }
  for (const [key, note] of Object.entries(DROPPED)) if (num(key) !== undefined) log(key, 'dropped', undefined, note);

  // Tone curves (points are 0-255, x then y).
  const readCurve = (key: string): CurvePoints | 'bad' | undefined => {
    const body = elementText(key);
    if (body === undefined) return undefined;
    const pts = [...body.matchAll(/<[\w:.-]*li\b[^>]*>\s*([-+\d.eE]+)\s*,\s*([-+\d.eE]+)\s*<\/[\w:.-]*li>/g)].map((m): [number, number] => [Number(m[1]) / 255, Number(m[2]) / 255]);
    if (pts.length < 2 || pts.length > 16) return 'bad';
    for (let i = 0; i < pts.length; i++) {
      const [x, y] = pts[i]!;
      if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1) || (i > 0 && !(x > pts[i - 1]![0]))) return 'bad';
    }
    return pts.map(([x, y]): [number, number] => [x, y]);
  };
  const isIdentity = (c: CurvePoints) => c.length === 2 && c[0]![0] === 0 && c[0]![1] === 0 && c[1]![0] === 1 && c[1]![1] === 1;
  const CURVES: readonly (readonly [string, string, string])[] = [
    ['ToneCurvePV2012', 'ToneCurve', 'rgb'],
    ['ToneCurvePV2012Red', 'ToneCurveRed', 'red'],
    ['ToneCurvePV2012Green', 'ToneCurveGreen', 'green'],
    ['ToneCurvePV2012Blue', 'ToneCurveBlue', 'blue'],
  ];
  for (const [key, legacyKey, param] of CURVES) {
    const used = elementText(key) !== undefined ? key : legacyKey;
    const c = readCurve(used);
    if (c === undefined) continue;
    const item = (status: PresetImportItem['status'], to?: string, note?: string) =>
      report.push({ setting: used, value: '', status, ...(to !== undefined ? { to } : {}), ...(note !== undefined ? { note } : {}) });
    if (c === 'bad') item('dropped', undefined, 'the curve has fewer than 2 or more than 16 points, or points out of order');
    else if (!isIdentity(c)) {
      set(curves, { [param]: c });
      item('mapped', `curves.${param}`, 'the points are used as they are (Adobe interpolates between them in its own way)');
    }
  }

  // Colour mixer.
  for (const band of BANDS) {
    const id = band.toLowerCase();
    for (const [kind, field, scale] of [['HueAdjustment', 'Hue', 30], ['SaturationAdjustment', 'Sat', 1], ['LuminanceAdjustment', 'Lum', 1]] as const) {
      const key = `${kind}${band}`;
      const v = num(key);
      if (v === undefined) continue;
      set(colorMixer, { [`${id}${field}`]: round(clamp((v / 100) * scale, -scale, scale)) });
      log(key, 'approximated', `colorMixer.${id}${field}`, 'Lightroom\'s HSL bands overlap in their own way; ours are OKLCh bands');
    }
  }
  linearAmount('Vibrance', vibrance, 'amount', 'vibrance');
  linearAmount('Saturation', saturation, 'amount', 'saturation');

  // Split toning / colour grading: (hue 0-359, saturation 0-100) per range.
  const wheels: readonly (readonly [string, string, 'shadows' | 'midtones' | 'highlights'])[] = [
    ['SplitToningShadowHue', 'SplitToningShadowSaturation', 'shadows'],
    ['ColorGradeShadowHue', 'ColorGradeShadowSat', 'shadows'],
    ['ColorGradeMidtoneHue', 'ColorGradeMidtoneSat', 'midtones'],
    ['SplitToningHighlightHue', 'SplitToningHighlightSaturation', 'highlights'],
    ['ColorGradeHighlightHue', 'ColorGradeHighlightSat', 'highlights'],
  ];
  for (const [hueKey, satKey, range] of wheels) {
    const s = num(satKey);
    if (s === undefined) continue;
    const hue = Number(attrs.get(hueKey) ?? 0);
    set(colorGrading, { [range]: hueColour(Number.isFinite(hue) ? hue : 0), [`${range}Strength`]: round(clamp(s / 100, 0, 1)) });
    log(satKey, 'approximated', `colorGrading.${range}`, 'hue and saturation become a colour and a strength; the tint is added in OKLab');
  }
  const balance = num('SplitToningBalance') ?? num('ColorGradeBalance');
  if (balance !== undefined && steps.some((s) => s.filter === colorGrading)) {
    set(colorGrading, { balance: round(clamp(balance / 100, -1, 1)) });
    log(attrs.has('SplitToningBalance') ? 'SplitToningBalance' : 'ColorGradeBalance', 'approximated', 'colorGrading.balance');
  }

  // Black and white.
  if (/^true$/i.test(attrs.get('ConvertToGrayscale') ?? '')) {
    steps.push({ filter: grayscale, params: {} });
    log('ConvertToGrayscale', 'approximated', 'grayscale', 'luminance weights instead of Lightroom\'s black & white mix');
  }

  // Effects.
  const vAmount = num('PostCropVignetteAmount');
  if (vAmount !== undefined) {
    const p: Record<string, number> = { amount: round(clamp(vAmount / 100, -1, 1)) };
    const mid = attrs.has('PostCropVignetteMidpoint') ? Number(attrs.get('PostCropVignetteMidpoint')) : undefined;
    const feather = attrs.has('PostCropVignetteFeather') ? Number(attrs.get('PostCropVignetteFeather')) : undefined;
    const round_ = attrs.has('PostCropVignetteRoundness') ? Number(attrs.get('PostCropVignetteRoundness')) : undefined;
    if (mid !== undefined && Number.isFinite(mid)) p.midpoint = round(clamp(mid / 100, 0, 1));
    if (feather !== undefined && Number.isFinite(feather)) p.feather = round(clamp(feather / 100, 0.05, 1));
    if (round_ !== undefined && Number.isFinite(round_)) p.roundness = round(clamp(round_ / 100, 0, 1));
    set(vignette, p);
    log('PostCropVignetteAmount', 'approximated', 'vignette', 'amount, midpoint, feather and roundness scaled by hand; the falloff differs');
  }
  const gAmount = num('GrainAmount');
  if (gAmount !== undefined) {
    const size = Number(attrs.get('GrainSize') ?? 25);
    set(grain, { amount: round(clamp(gAmount / 100, 0, 1)), size: round(clamp(1 + (Number.isFinite(size) ? size : 25) / 100 * 7, 1, 8)) });
    log('GrainAmount', 'approximated', 'grain', 'amount and size scaled by hand');
  }

  // Parts of the file that hold more than numbers.
  for (const [key, note] of Object.entries(DROPPED_ELEMENTS)) {
    const body = elementText(key);
    if (body !== undefined && body.replace(/<[^>]*>/g, '').trim() !== '' || (body !== undefined && /<[\w:.-]*li\b/.test(body))) {
      report.push({ setting: key, value: '', status: 'dropped', note });
    }
  }

  // Lightroom applies its panels in its own order; ours follows it for the settings we have.
  const ORDER = [whiteBalance, exposure, contrast, shadowsHighlights, levels, blackPoint, curves, vibrance, saturation, colorMixer, colorGrading, unsharpMask, grayscale, vignette, grain];
  steps.sort((a, b) => ORDER.indexOf(a.filter as never) - ORDER.indexOf(b.filter as never));
  report.sort((a, b) => a.setting.localeCompare(b.setting));

  return { ...(name !== undefined ? { name } : {}), steps, edit: serializeChain(steps), report };
}
