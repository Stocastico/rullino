import { parseEdit } from '@rullino/core';
import { filters } from '@rullino/filters';
import { describe, expect, it } from 'vitest';
import { importLightroomPreset } from './lightroom';

const xmp = (attrs: string, children = '') => `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:lr="http://ns.adobe.com/camera-raw-settings/1.0/" lr:PresetType="Normal" lr:Version="15.0" ${attrs}>
<lr:Name><rdf:Alt><rdf:li xml:lang="x-default">My Preset</rdf:li></rdf:Alt></lr:Name>
${children}
</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;

const params = (r: ReturnType<typeof importLightroomPreset>, id: string) => r.steps.find((s) => s.filter.id === id)?.params as Record<string, any> | undefined;

describe('importLightroomPreset', () => {
  it('reads the preset name and finds the namespace by URI, whatever the prefix', () => {
    const r = importLightroomPreset(xmp('lr:Exposure2012="+0.50"').replaceAll('lr:', 'crs:').replace('xmlns:lr=', 'xmlns:crs='));
    expect(r.name).toBe('My Preset');
    expect(params(r, 'exposure')).toEqual({ ev: 0.5 });
  });

  it('maps the basic panel onto our filters, in a fixed order', () => {
    const r = importLightroomPreset(xmp('lr:Exposure2012="+1.00" lr:Contrast2012="+25" lr:Highlights2012="-40" lr:Shadows2012="+30" lr:Vibrance2012="+20" lr:Saturation="-10"'.replace('Vibrance2012', 'Vibrance')));
    expect(r.steps.map((s) => s.filter.id)).toEqual(['exposure', 'contrast', 'shadowsHighlights', 'vibrance', 'saturation']);
    expect(params(r, 'contrast')).toEqual({ amount: 0.25 });
    expect(params(r, 'shadowsHighlights')).toEqual({ highlights: -0.4, shadows: 0.3 });
    expect(params(r, 'vibrance')).toEqual({ amount: 0.2 });
    expect(params(r, 'saturation')).toEqual({ amount: -0.1 });
  });

  it('turns whites and blacks into levels and black point, with signs that brighten as Lightroom does', () => {
    const up = importLightroomPreset(xmp('lr:Whites2012="+50" lr:Blacks2012="+50"'));
    expect(params(up, 'levels')!.inWhite).toBeLessThan(1); // brighter whites: the white point comes down
    expect(params(up, 'blackPoint')!.amount).toBeLessThan(0); // lifted blacks: negative amount
    const down = importLightroomPreset(xmp('lr:Whites2012="-50"'));
    expect(params(down, 'levels')!.outWhite).toBeLessThan(1);
  });

  it('reports each setting as mapped, approximated or dropped, and ignores zeros and metadata', () => {
    const r = importLightroomPreset(xmp('lr:Exposure2012="0.00" lr:Contrast2012="+10" lr:Texture="+30" lr:Dehaze="+10" lr:ProcessVersion="11.0"'));
    const by = (k: string) => r.report.find((i) => i.setting === k);
    expect(by('Contrast2012')).toMatchObject({ status: 'approximated', value: '+10' });
    expect(by('Texture')).toMatchObject({ status: 'dropped' });
    expect(by('Dehaze')).toMatchObject({ status: 'dropped' });
    expect(by('Exposure2012')).toBeUndefined();
    expect(by('ProcessVersion')).toBeUndefined();
  });

  it('reads the point curves exactly (0-255 to 0-1), for the RGB and per-channel curves', () => {
    const li = (...pts: string[]) => pts.map((p) => `<rdf:li>${p}</rdf:li>`).join('');
    const r = importLightroomPreset(xmp('', `<lr:ToneCurvePV2012><rdf:Seq>${li('0, 0', '64, 48', '255, 255')}</rdf:Seq></lr:ToneCurvePV2012>
<lr:ToneCurvePV2012Red><rdf:Seq>${li('0, 20', '255, 255')}</rdf:Seq></lr:ToneCurvePV2012Red>
<lr:ToneCurvePV2012Blue><rdf:Seq>${li('0, 0', '255, 255')}</rdf:Seq></lr:ToneCurvePV2012Blue>`));
    expect(params(r, 'curves')).toEqual({ rgb: [[0, 0], [64 / 255, 48 / 255], [1, 1]], red: [[0, 0.0784313725490196], [1, 1]] });
    expect(r.report.find((i) => i.setting === 'ToneCurvePV2012')).toMatchObject({ status: 'mapped' });
  });

  it('drops a curve it cannot read, and the parametric curve, with a note', () => {
    const r = importLightroomPreset(xmp('lr:ParametricShadows="+20"', '<lr:ToneCurvePV2012><rdf:Seq><rdf:li>10, 10</rdf:li><rdf:li>5, 5</rdf:li></rdf:Seq></lr:ToneCurvePV2012>'));
    expect(params(r, 'curves')).toBeUndefined();
    expect(r.report.find((i) => i.setting === 'ToneCurvePV2012')).toMatchObject({ status: 'dropped' });
    expect(r.report.find((i) => i.setting === 'ParametricShadows')).toMatchObject({ status: 'dropped' });
  });

  it('maps the eight HSL bands (hue ±100 to ±30 degrees)', () => {
    const r = importLightroomPreset(xmp('lr:HueAdjustmentOrange="+50" lr:SaturationAdjustmentBlue="-40" lr:LuminanceAdjustmentAqua="+20"'));
    expect(params(r, 'colorMixer')).toEqual({ orangeHue: 15, blueSat: -0.4, aquaLum: 0.2 });
  });

  it('maps split toning to colour grading, hue and saturation to a colour and a strength', () => {
    const r = importLightroomPreset(xmp('lr:SplitToningShadowHue="210" lr:SplitToningShadowSaturation="40" lr:SplitToningHighlightHue="40" lr:SplitToningHighlightSaturation="60" lr:SplitToningBalance="-20"'));
    const p = params(r, 'colorGrading')!;
    expect(p.shadowsStrength).toBeCloseTo(0.4);
    expect(p.highlightsStrength).toBeCloseTo(0.6);
    expect(p.balance).toBeCloseTo(-0.2);
    expect(p.shadows[2]).toBeGreaterThan(p.shadows[0]); // hue 210: blue-ish
    expect(p.highlights[0]).toBeGreaterThan(p.highlights[2]); // hue 40: orange-ish
    expect(p.midtonesStrength).toBeUndefined();
  });

  it('maps the colour grading wheels (midtones too)', () => {
    const r = importLightroomPreset(xmp('lr:ColorGradeMidtoneHue="120" lr:ColorGradeMidtoneSat="50"'));
    const p = params(r, 'colorGrading')!;
    expect(p.midtonesStrength).toBeCloseTo(0.5);
    expect(p.midtones[1]).toBeGreaterThan(p.midtones[0]); // green
  });

  it('maps vignette and grain', () => {
    const r = importLightroomPreset(xmp('lr:PostCropVignetteAmount="-30" lr:PostCropVignetteMidpoint="60" lr:PostCropVignetteFeather="80" lr:PostCropVignetteRoundness="+50" lr:GrainAmount="40" lr:GrainSize="50"'));
    expect(params(r, 'vignette')).toEqual({ amount: -0.3, midpoint: 0.6, feather: 0.8, roundness: 0.5 });
    expect(params(r, 'grain')).toMatchObject({ amount: 0.4 });
    expect(params(r, 'grain')!.size).toBeCloseTo(4.5);
  });

  it('white balance: a relative temperature maps, an absolute one in Kelvin is dropped', () => {
    const rel = importLightroomPreset(xmp('lr:Temperature="+30" lr:Tint="+15"'));
    expect(params(rel, 'whiteBalance')).toEqual({ temperature: 0.3, tint: 0.1 });
    const abs = importLightroomPreset(xmp('lr:Temperature="5200" lr:Tint="+5"'));
    expect(params(abs, 'whiteBalance')!.tint).toBeCloseTo(5 / 150, 5);
    expect(params(abs, 'whiteBalance')!.temperature).toBeUndefined();
    expect(abs.report.find((i) => i.setting === 'Temperature')).toMatchObject({ status: 'dropped' });
  });

  it('converts to black and white, and reports local adjustments and embedded looks as dropped', () => {
    const r = importLightroomPreset(xmp('lr:ConvertToGrayscale="True"', '<lr:MaskGroupBasedCorrections><rdf:Seq><rdf:li/></rdf:Seq></lr:MaskGroupBasedCorrections>'));
    expect(r.steps.map((s) => s.filter.id)).toEqual(['grayscale']);
    expect(r.report.find((i) => i.setting === 'MaskGroupBasedCorrections')).toMatchObject({ status: 'dropped' });
  });

  it('clarity becomes a broad unsharp mask when positive and is dropped when negative', () => {
    expect(params(importLightroomPreset(xmp('lr:Clarity2012="+50"')), 'unsharpMask')).toMatchObject({ amount: expect.any(Number), sigma: 20 });
    const neg = importLightroomPreset(xmp('lr:Clarity2012="-50"'));
    expect(neg.steps).toEqual([]);
    expect(neg.report[0]).toMatchObject({ setting: 'Clarity2012', status: 'dropped' });
  });

  it('gives a valid edit document that parses with every filter', () => {
    const r = importLightroomPreset(xmp('lr:Exposure2012="+0.5" lr:Contrast2012="+20" lr:GrainAmount="30" lr:PostCropVignetteAmount="-20"'));
    expect(() => parseEdit(r.edit, { filters })).not.toThrow();
  });

  it('refuses text that is not an XMP packet with camera raw settings', () => {
    expect(() => importLightroomPreset('hello')).toThrow(/Lightroom preset/);
    expect(() => importLightroomPreset('<x:xmpmeta xmlns:x="adobe:ns:meta/"></x:xmpmeta>')).toThrow(/camera-raw-settings/);
  });

  it('clamps out-of-range values into the filters\' ranges', () => {
    expect(params(importLightroomPreset(xmp('lr:Contrast2012="+250"')), 'contrast')).toEqual({ amount: 1 });
    expect(params(importLightroomPreset(xmp('lr:Exposure2012="+9"')), 'exposure')).toEqual({ ev: 5 });
  });
});
