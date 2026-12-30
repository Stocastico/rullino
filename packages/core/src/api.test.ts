import { describe, expect, it } from 'vitest';
import * as api from './index';

// The public API of @rullino/core: adding or removing an export is a deliberate change that shows up here.
describe('@rullino/core public API', () => {
  it('exports exactly these runtime names', () => {
    expect(Object.keys(api).sort()).toEqual([
    'CHAIN_VERSION', 'COLOR_SPACES', 'EDIT_VERSION', 'GpuError', 'IDENTITY_GEOMETRY', 'MAX_IMAGE_SIDE', 'MAX_LUT_SIZE', 'NODE_KINDS', 'ParseError', 'Pipeline', 'ShaderCompileError', 'WebGpuUnavailableError', 'activeSteps', 'applyEdit', 'applyGainMap', 'applyGeometry', 'applyGeometryCpu', 'applyLutCpu', 'compareImages', 'createGpuContext', 'createImage', 'createLut', 'createRasterMask', 'decodeSrgb8', 'defaultParams', 'defineFilter', 'describeTemplate', 'downscale', 'downscaleCpu', 'encodeImage', 'encodePng', 'encodeSrgb16', 'encodeSrgb8', 'exportImage', 'fillShape', 'fitWithin', 'flipGeometry', 'formatCube', 'fromFloat16Array', 'gainMapWeight', 'geometryFrame', 'histogramSrgb8', 'identityLut', 'importImage', 'isIdentityGeometry', 'isSrgbProfile', 'linearToOklab', 'linearToSrgb', 'luminance', 'lutFromFunction', 'magicWand', 'makeGainMap', 'manageSource', 'maskImage', 'maskValue', 'migrateChain', 'migrateEdit', 'oklabToLinear', 'outputProfile', 'paintStroke', 'parse3dl', 'parseChain', 'parseCube', 'parseEdit', 'parseHald', 'parseIcc', 'profileImage', 'readImage', 'readSrgb8', 'reconstructHdr', 'refineMask', 'releaseTexture', 'resampleRaster', 'resolveParams', 'resolveTemplate', 'runChainCpu', 'runFilter', 'sampleCurve', 'sampleImage', 'sdrFromHdr', 'serializeChain', 'srgbToLinear', 'toFloat16Array', 'turnGeometry', 'uploadImage', 'uploadSrgb8', 'validateGeometry', 
    ]);
  });

  it('keeps the plumbing under the unstable "./internal" subpath', async () => {
    const internal = await import('./internal');
    expect(Object.keys(internal).sort()).toEqual([
    'CURVE_SAMPLES', 'PRIMARIES', 'SRGB_PRIMARIES', 'WORKING_FORMAT', 'XYZ_D50_TO_LINEAR_SRGB', 'applyEditPixels', 'bandReach', 'bindSources', 'blendMask', 'blendMasked', 'chainDocument', 'checkMixSizes', 'colorWgsl', 'createWorkingTexture', 'curveLut', 'curveSamplerWgsl', 'curveSamplersWgsl', 'decodeTransfer', 'effectiveParams', 'encodeColour', 'encodeSamples', 'encodeToTexture', 'encodeTransfer', 'evalCurve', 'exportSamples', 'float16ToFloat32', 'float32ToFloat16', 'fromLinearSrgb', 'fusedShader', 'gamutMapOklab', 'imageSamplerWgsl', 'imageTexture', 'inGamut', 'inv3', 'lutSamplerWgsl', 'lutTexture', 'mixMask', 'mul3', 'namespaceWgsl', 'openEdit', 'packParams', 'paramsLayout', 'paramsStructWgsl', 'passShader', 'planBands', 'planSegments', 'planTiles', 'poolStats', 'profileToXyz', 'readTextureBytes', 'recordTables', 'renderMask', 'reportGpuError', 'resizeSize', 'rgbToXyzD50', 'runChainBand', 'runChainBandRows', 'runChainBands', 'runChainTiled', 'runFused', 'runGraphCpu', 'runGraphGpu', 'runMultipass', 'runPointwise', 'runStepCpu', 'sampleCurveLut', 'scaleParams', 'setPoolLimit', 'stepReach', 'sumStats', 'tableResolvers', 'toGpuError', 'toLinearSrgb', 'twoPhaseStat', 'uploadHalves', 'uploadSrgb8Rect', 'validateMask', 'validateSchema', 'walkGraph', 'wholeFrame', 'writeIcc',
    ]);
    const publicNames = new Set(Object.keys(api));
    for (const name of Object.keys(internal)) expect(publicNames.has(name), `${name} is public and internal`).toBe(false);
  });
});
