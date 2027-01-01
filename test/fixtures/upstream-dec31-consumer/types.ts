import { createAirGaussianKernel, AirMarchingCubes, makeAirVolumeAtlasLayout, airVolumeTransmittance, createAirVoxelProbeBaker, createAirVolumetricParticleField, AirTransmissionCapture, postProcess, Mask, MaskComponent, Graphics, GraphicsComponent, Canvas, CanvasComponent, GLTFLoader, configureGLTFLoaderDefaults, rendering, PipelineStateManager, type AirTransmissionOptics, type AirApp } from 'cocosair.js';
const kernel = createAirGaussianKernel({ sigma: 4, radius: 10, filter: 'linear', mode: 'paired' });
const taps: number = kernel.taps.length;
const surface = new AirMarchingCubes({ resolution: 2 }).extract(new Float32Array(8), 0);
const index: Uint32Array = surface.indices;
const atlas = makeAirVolumeAtlasLayout(16, 8);
const attenuation: number = airVolumeTransmittance(Math.log(2), 2);
const taa = new postProcess.TAA(); taa.temporalUpscale = true; taa.reconstructionFilter = 'lanczos2'; taa.resetHistory();
taa.autoRigidMotion = true;
const automatic: boolean = taa.autoRigidMotion;
// @ts-expect-error auto motion opt-in must stay boolean, never any/string
const invalidAutomatic: string = taa.autoRigidMotion;
// @ts-expect-error do not accept a string for the opt-in
taa.autoRigidMotion = 'true';
const capture = new AirTransmissionCapture(); capture.mainCamera = null;
async function native(app: AirApp) {
    const baker = await createAirVoxelProbeBaker(app);
    const field = await createAirVolumetricParticleField(app, { count: 1000, width: 64, height: 64 });
    const ready: boolean = baker.progress.ready;
    const atlasWidth: number = field.atlasTexture.width;
    // @ts-expect-error readiness cannot masquerade as string/any
    const badReady: string = baker.progress.ready;
    // @ts-expect-error atlas dimension cannot masquerade as string/any
    const badWidth: string = field.atlasTexture.width;
    return [baker, field, ready, atlasWidth, badReady, badWidth];
}
// @ts-expect-error only the public package exports are importable
import { absent } from 'cocosair.js/src/air/rendering/voxel-probe-baker';
// @ts-expect-error invalid reconstruction filter
const badFilter: typeof taa.reconstructionFilter = 'bicubic-unknown';
// @ts-expect-error invalid kernel spacing type
createAirGaussianKernel({ sigma: 4, radius: '10' });
// @ts-expect-error invalid marching input typed data
new AirMarchingCubes({ resolution: 2 }).extract(new Uint8Array(8), 0);
// @ts-expect-error required app ownership
createAirVoxelProbeBaker();
// @ts-expect-error invalid volume profile
function badVolume(app: AirApp) { return createAirVolumetricParticleField(app, { count: 1000, width: 64, height: 64, profile: 'rain' }); }
void [taps, index, atlas, attenuation, native, absent, badFilter, badVolume, automatic, invalidAutomatic];

// Actual authored code uses the canonical Mask/Graphics member exports;
// their packaged self-module re-exports must resolve to the same types.
declare const mask: Mask;
declare const graphics: Graphics;
const canonicalMask: MaskComponent = mask;
const canonicalGraphics: GraphicsComponent = graphics;
const alternateGraphics: Graphics = canonicalGraphics;
const canvasAlias: typeof Canvas = CanvasComponent;
const lineWidth: number = graphics.lineWidth;
// @ts-expect-error the aliased member remains typed
const badLineWidth: string = alternateGraphics.lineWidth;
void [canonicalMask, alternateGraphics, canvasAlias, lineWidth, badLineWidth];

const iblOnly = new GLTFLoader({ iblGGXMultiscatter: true, directGGXMultiscatter: false });
const directOnly = new GLTFLoader({ directGGXMultiscatter: true, iblGGXMultiscatter: false });
// @ts-expect-error new quality flag is a boolean, not an arbitrary string
new GLTFLoader({ iblGGXMultiscatter: 'true' });
// @ts-expect-error per-material quality experiment must not enter the URL-only native cache
configureGLTFLoaderDefaults({ iblGGXMultiscatter: true });
void [iblOnly, directOnly];

const viewOptions: AirTransmissionOptics = { experimentalWebGPUMultiView: true };
capture.configureOptics(viewOptions);
// @ts-expect-error WebGPU multi-view optics is an explicit boolean opt-in.
capture.configureOptics({ experimentalWebGPUMultiView: 'true' });
type NativePrepare = typeof PipelineStateManager.prepareRenderPipelineStateAsync;
declare const prepareNative: NativePrepare;
const nativePrepare: NativePrepare = prepareNative;
async function preparedGraph(pipeline: ReturnType<typeof rendering.createCustomPipeline>, signal: AbortSignal) {
    // Only the admitted Custom WebGPU single-raster graph supports this optional API.
    if (!pipeline.executePreparedRasterGraph) return;
    const result = await pipeline.executePreparedRasterGraph(signal, 15000);
    const packets: number = result.packetCount;
    const pipelines: number = result.pipelineCount;
    const rendered: true = result.rendered;
    // @ts-expect-error preparation is not an arbitrary task or signal string.
    pipeline.executePreparedRasterGraph('bad signal');
    // @ts-expect-error count cannot become any/string.
    const invalidPackets: string = result.packetCount;
    return { packets, pipelines, rendered, invalidPackets };
}
void [nativePrepare, preparedGraph];
