import { EDITOR } from 'internal:constants';
import { Mat4, Vec2, Vec4 } from '../../../core';
import { API, ClearFlagBit, Format, FormatFeatureBit, Texture } from '../../../gfx';
import { Camera, CameraUsage } from '../../../render-scene/scene';
import { Pipeline } from '../../custom/pipeline';
import { ResourceResidency } from '../../custom/types';
import { getCameraUniqueID } from '../../custom/define';
import { TAA } from '../components/taa';
import { TAAMask } from '../components/taa-mask';
import { passContext } from '../utils/pass-context';
import { disablePostProcessForDebugView, getRTFormatBeforeToneMapping } from './base-pass';
import { getSetting, SettingPass } from './setting-pass';
import { builtinResMgr } from '../../../asset/asset-manager';
import { Material, Texture2D } from '../../../asset/assets';
import { MaterialInstance } from '../../../render-scene';
import { TAARigidMotion } from '../../../../air/builtin/taa-rigid-motion';
import { TAAAutoRigidMotion } from '../../../../air/builtin/taa-auto-rigid-motion';
import type { WebGPUDevice } from '../../../gfx/webgpu/webgpu-device';
import { airTemporalUpscaleEffect } from '../../../../air/builtin/taa-upscale';
import { airWebGL2TAAFragment } from '../../../../air/builtin/taa-depth-clamp';

const halton8 = [
    new Vec2(0.5, 1.0 / 3),
    new Vec2(0.25, 2.0 / 3),
    new Vec2(0.75, 1.0 / 9),
    new Vec2(0.125, 4.0 / 9),
    new Vec2(0.625, 7.0 / 9),
    new Vec2(0.375, 2.0 / 9),
    new Vec2(0.875, 5.0 / 9),
    new Vec2(0.0625, 8.0 / 9),
];
halton8.forEach((v) => {
    v.x -= 0.5;
    v.y -= 0.5;
});

const SampleOffsets = {
    // 2xMSAA
    // Pattern docs: http://msdn.microsoft.com/en-us/library/windows/desktop/ff476218(v=vs.85).aspx
    //   N.
    //   .S
    x2: [
        new Vec2(-4.0 / 16.0, -4.0 / 16.0),
        new Vec2(4.0 / 16.0, 4.0 / 16.0),
    ],

    // 3xMSAA
    //   A..
    //   ..B
    //   .C.
    // Rolling circle pattern (A,B,C).
    x3: [
        new Vec2(-2.0 / 3.0, -2.0 / 3.0),
        new Vec2(2 / 3, 0 / 3),
        new Vec2(0 / 3, 2 / 3),
    ],

    // 4xMSAA
    // Pattern docs: http://msdn.microsoft.com/en-us/library/windows/desktop/ff476218(v=vs.85).aspx
    //   .N..
    //   ...E
    //   W...
    //   ..S.
    // Rolling circle pattern (N,E,S,W).
    x4: [
        new Vec2(-2 / 16, -6 / 16),
        new Vec2(6 / 16, -2 / 16),
        new Vec2(2 / 16, 6 / 16),
        new Vec2(-6 / 16, 2 / 16),
    ],

    x5: [
        // Compressed 4 sample pattern on same vertical and horizontal line (less temporal flicker).
        // Compressed 1/2 works better than correct 2/3 (reduced temporal flicker).
        //   . N .
        //   W . E
        //   . S .
        // Rolling circle pattern (N,E,S,W).
        new Vec2(0, -1 / 2),
        new Vec2(1 / 2, 0),
        new Vec2(0, 1 / 2),
        new Vec2(-1 / 2, 0),
    ],

    halton8,
};

class CameraHistory {
    constructor (public readonly slot: number) {}
    readonly previous = new Mat4();
    readonly offset = new Vec2();
    readonly params = new Vec4();
    readonly size = new Vec4();
    frame = -1;
    output = 0;
    valid = false;
    width = 0;
    height = 0;
    window: Camera['window'] | undefined;
    scene: Camera['scene'] | undefined;
    setting: TAA | undefined;
    revision = 0;
    material: MaterialInstance | undefined;
    maskMaterial: MaterialInstance | undefined;
    rigidMotion: TAARigidMotion | undefined;
    autoRigidMotion: TAAAutoRigidMotion | undefined;
    snapshotMaterial: MaterialInstance | undefined;
    compositeMaterial: MaterialInstance | undefined;
    isolateTransparent = false;
    temporalUpscale = false;
    temporalMaterial: MaterialInstance | undefined;
    temporalDepthMaterial: MaterialInstance | undefined;
    temporalDepthFormat = Format.R32F;
    nativeWidth = 0;
    nativeHeight = 0;
    readonly previousProjInv = new Mat4();
    readonly previousOffset = new Vec2();
    temporalReason = '';
    autoRigidMotionReason = '';

    reset (): void {
        this.valid = false;
        this.frame = -1;
        this.rigidMotion?.reset();
        this.autoRigidMotion?.reset();
    }
}

export class TAAPass extends SettingPass {
    get setting (): TAA { return getSetting(TAA); }

    name = 'TAAPass';
    effectName = 'pipeline/post-process/taa';
    outputNames = ['TAA_First', 'TAA_Second'];
    private readonly histories = new Map<Camera, CameraHistory>();
    private readonly idle: CameraHistory[] = [];
    private nextSlot = 0;
    private temporalBase: Material | undefined;
    private stockVariant: { name: string; program: string; hash: number; fragment: string; supported: boolean } | undefined;

    /** Recycle by peak concurrent cameras instead of accumulating persistent targets per camera ID. */
    beginFrame (cameras: ReadonlySet<Camera>): void {
        for (const camera of this.histories.keys()) {
            if (!cameras.has(camera)) this.disableCamera(camera);
        }
    }

    disableCamera (camera: Camera): void {
        const state = this.histories.get(camera);
        if (!state) return;
        this.histories.delete(camera);
        state.reset();
        state.window = undefined;
        state.scene = undefined;
        state.setting = undefined;
        state.maskMaterial?.setProperty('motionMaskTex', builtinResMgr.get('black-texture') as Texture2D);
        state.temporalMaterial?.setProperty('airPrevDepthTex', builtinResMgr.get('black-texture') as Texture2D);
        state.temporalMaterial?.setProperty('airObjectMotionTex', builtinResMgr.get('black-texture') as Texture2D);
        state.temporalMaterial?.setProperty('motionMaskTex', builtinResMgr.get('black-texture') as Texture2D);
        state.rigidMotion?.destroy();
        state.rigidMotion = undefined;
        state.autoRigidMotion?.destroy();
        state.autoRigidMotion = undefined;
        this.idle.push(state);
    }

    checkEnable (camera: Camera): boolean {
        return super.checkEnable(camera)
            && !(EDITOR && camera.cameraUsage === CameraUsage.PREVIEW)
            && !disablePostProcessForDebugView();
    }

    private historyName (state: CameraHistory, index: number): string {
        return `${this.outputNames[index]}${this.name}_${this._id}_${state.slot}`;
    }

    private opaqueSnapshot (state: CameraHistory): string {
        return `TAA_OpaqueSource_${this._id}_${state.slot}`;
    }

    private compositeName (state: CameraHistory): string {
        return `TAA_Composited_${this._id}_${state.slot}`;
    }

    captureOpaqueColor (camera: Camera, ppl: Pipeline, source: string): void {
        const state = this.histories.get(camera);
        if (!state?.isolateTransparent) return;
        const target = this.opaqueSnapshot(state);
        if (!state.snapshotMaterial) state.snapshotMaterial = new MaterialInstance({ parent: this.material });
        const snapshot = state.snapshotMaterial;
        snapshot.setProperty('taaParams1', new Vec4(0, 0, 0, 2));
        passContext.clearFlag = ClearFlagBit.COLOR;
        Vec4.set(passContext.clearColor, 0, 0, 0, 1);
        passContext.material = snapshot;
        passContext
            .updatePassViewPort()
            .addRenderPass('DeferredTAA0', `CameraTAASnapshot${getCameraUniqueID(camera)}`)
            .setPassInput(source, 'inputTexture')
            .setPassInput(passContext.depthSlotName, 'depthTex')
            .setPassInput(source, 'taaPrevTexture')
            .addRasterView(target, getRTFormatBeforeToneMapping(ppl))
            .blitScreen(0)
            .version();
    }

    slotName (camera: Camera, index = 0): string {
        const state = this.histories.get(camera);
        if (!state || !this.checkEnable(camera)) return this.lastPass!.slotName(camera, index);
        return state.isolateTransparent ? this.compositeName(state) : this.historyName(state, state.output);
    }

    /** Offset from resolved UV to the current depth raster. Undefined unless isolation is active. */
    getIsolatedRasterOffset (camera: Camera): Vec2 | undefined {
        const state = this.histories.get(camera);
        return state?.isolateTransparent ? state.offset : undefined;
    }

    /** @internal Resolved native UV to current jittered depth raster. */
    getAirTemporalRasterUVOffset (camera: Camera): readonly [number, number] | null {
        const state = this.histories.get(camera);
        return state?.temporalUpscale ? [-state.offset.x * 0.5, -state.offset.y * 0.5] : null;
    }

    private supportsStockVariant (): boolean {
        const effect = this.material.effectAsset;
        const shader = effect?.shaders.find((entry) => entry.name === `${this.effectName}|vs|fs`);
        const fragment = shader?.glsl3.frag;
        if (!effect || !shader || !fragment) return false;
        const cached = this.stockVariant;
        if (cached && cached.name === effect.name && cached.program === shader.name
            && cached.hash === shader.hash && cached.fragment === fragment) return cached.supported;
        const supported = airWebGL2TAAFragment(effect.name, shader.name, shader.hash, fragment) !== fragment;
        this.stockVariant = { name: effect.name, program: shader.name, hash: shader.hash, fragment, supported };
        return supported;
    }

    private temporalDepthName (state: CameraHistory, index: number): string {
        return `AIR_TAAU_Depth_${this._id}_${state.slot}_${state.temporalDepthFormat}_${index}`;
    }

    private borrowTemporalDepth (ppl: Pipeline, state: CameraHistory): Texture | null {
        const web = ppl as Pipeline & {
            getAirTemporalDepthTexture?: (name: string, format: Format, width: number, height: number) => Texture | null;
        };
        return web.getAirTemporalDepthTexture?.(
            this.temporalDepthName(state, state.output), state.temporalDepthFormat, state.width, state.height,
        ) ?? null;
    }

    /** @internal Diagnostic status, never equate a configured setting with an active backend. */
    getTemporalUpscaleStatus (camera: Camera): { active: boolean; reason: string; motionReason?: string } {
        const state = this.histories.get(camera);
        return { active: state?.temporalUpscale ?? false, reason: state?.temporalReason ?? 'camera not active',
            ...(state?.setting?.autoRigidMotion ? { motionReason: state.autoRigidMotionReason } : {}) };
    }

    private prepareTemporal (camera: Camera, ppl: Pipeline, state: CameraHistory, setting: TAA): void {
        let reason = 'not requested';
        let enabled = false;
        let format = Format.UNKNOWN;
        if (setting.temporalUpscale) {
            const viewport = camera.viewport;
            const features = FormatFeatureBit.RENDER_TARGET | FormatFeatureBit.SAMPLED_TEXTURE;
            for (const candidate of [Format.R32F, Format.RGBA32F]) {
                if ((ppl.device.getFormatFeatures(candidate) & features) === features) { format = candidate; break; }
            }
            if ((ppl.device.gfxAPI !== API.WEBGL2 && ppl.device.gfxAPI !== API.WEBGPU) || EDITOR) reason = 'WebGL2/WebGPU runtime required';
            else if (viewport.x !== 0 || viewport.y !== 0 || viewport.width !== 1 || viewport.height !== 1) reason = 'full viewport required';
            else if (setting.isolateTransparentHistory || camera.node.getComponent(TAAMask)?.mask) reason = 'transparent isolation/authored mask not supported with temporal upscale';
            else if (passContext.shadingScale < 0.5 || passContext.shadingScale > 1) reason = 'scene shading scale outside [0.5,1]';
            else if (format === Format.UNKNOWN) reason = 'sampleable float depth render target unavailable';
            else if (typeof (ppl as any).getAirTemporalDepthTexture !== 'function') reason = 'persistent depth history unavailable';
            else if (!this.supportsStockVariant()) reason = 'unsupported stock effect';
            else {
                try {
                    if (!this.temporalBase) {
                        const materialEffect = this.material.effectAsset;
                        const effect = materialEffect && airTemporalUpscaleEffect(materialEffect);
                        if (effect) {
                            const base = new Material();
                            base.initialize({ effectAsset: effect });
                            this.temporalBase = base;
                        }
                    }
                    if (this.temporalBase?.passes.length) { enabled = true; reason = 'active'; }
                    else reason = 'effect could not be derived';
                } catch (error) {
                    reason = 'effect registration failed: ' + String(error);
                }
            }
        }
        const nw = camera.window.width;
        const nh = camera.window.height;
        if (state.temporalUpscale !== enabled || state.temporalDepthFormat !== format || state.nativeWidth !== nw || state.nativeHeight !== nh) state.reset();
        if (setting.temporalUpscale && !enabled && state.temporalReason !== reason) console.warn('AIR_TAAU_FALLBACK:', reason);
        state.temporalUpscale = enabled;
        state.temporalReason = reason;
        state.temporalDepthFormat = format;
        state.nativeWidth = nw;
        state.nativeHeight = nh;
    }

    prepareCamera (camera: Camera, ppl: Pipeline, allowsIsolation = false): void {
        let state = this.histories.get(camera);
        if (!state) {
            state = this.idle.pop() ?? new CameraHistory(this.nextSlot++);
            this.histories.set(camera, state);
        }
        const { width, height } = passContext.viewport;
        const setting = this.setting;
        this.prepareTemporal(camera, ppl, state, setting);
        let isolateTransparent = false;
        if (allowsIsolation && setting.isolateTransparentHistory && ppl.device.gfxAPI === API.WEBGL2
            && !EDITOR && !camera.node.getComponent(TAAMask)?.mask) {
            isolateTransparent = this.supportsStockVariant();
        }
        if (state.isolateTransparent !== isolateTransparent) state.reset();
        state.isolateTransparent = isolateTransparent;
        if (state.width !== width || state.height !== height || state.window !== camera.window
            || state.scene !== camera.scene || state.setting !== setting || state.revision !== setting.historyRevision) {
            state.reset();
            state.width = width;
            state.height = height;
            state.window = camera.window;
            state.scene = camera.scene;
            state.setting = setting;
            state.revision = setting.historyRevision;
        }

        state.frame = (state.frame + 1) % SampleOffsets.halton8.length;
        const sample = SampleOffsets.halton8[state.frame];
        (camera as any)._isProjDirty = true;
        camera.update(true);
        const proj = camera.matProj;
        if (ppl.device.gfxAPI === API.WEBGL2 || state.temporalUpscale) {
            // Balance the two horizontal strata in every pair and reverse
            // successive pairs using Thue–Morse parity. A period-two pattern
            // can lock onto repeating camera motion and miss thin vertical edges.
            const parity = (state.frame ^ (state.frame >> 1) ^ (state.frame >> 2)) & 1;
            const sampleX = this.supportsStockVariant() ? (parity === 0 ? -0.25 : 0.25) : sample.x;
            const dx = sampleX * setting.sampleScale * 2 / Math.max(1, width);
            const dy = sample.y * setting.sampleScale * 2 / Math.max(1, height);
            // Shift clip XY by NDC delta times W; this is depth-independent for either projection.
            proj.m00 += dx * proj.m03; proj.m01 += dy * proj.m03;
            proj.m04 += dx * proj.m07; proj.m05 += dy * proj.m07;
            proj.m08 += dx * proj.m11; proj.m09 += dy * proj.m11;
            proj.m12 += dx * proj.m15; proj.m13 += dy * proj.m15;
            // The resolve subtracts this value in its current-image lookup.
            state.offset.set(-dx, -dy * ppl.device.capabilities.screenSpaceSignY);
        } else {
            // WebGPU shader-space conventions need their own runtime verification.
            state.offset.set(sample.x * setting.sampleScale / Math.max(1, width), sample.y * setting.sampleScale / Math.max(1, height));
            proj.m12 += state.offset.x;
            proj.m13 += state.offset.y;
        }
        Mat4.invert(camera.matProjInv, proj);
        Mat4.multiply(camera.matViewProj, proj, camera.matView);
        Mat4.invert(camera.matViewProjInv, camera.matViewProj);
        camera.frustum.update(camera.matViewProj, camera.matViewProjInv);
    }

    private renderTemporal (camera: Camera, ppl: Pipeline, state: CameraHistory): void {
        const setting = this.setting;
        const cameraID = getCameraUniqueID(camera);
        const black = builtinResMgr.get('black-texture') as Texture2D;
        const priorDepth = state.valid ? this.borrowTemporalDepth(ppl, state) : null;
        if (!priorDepth) state.valid = false;
        const previous = state.output;
        const next = state.valid ? 1 - previous : 0;
        const input = this.lastPass!.slotName(camera, 0);
        if (!state.temporalDepthMaterial) {
            state.temporalDepthMaterial = new MaterialInstance({ parent: this.temporalBase! });
            // The inherited fullscreen pass blends ONE/ZERO, i.e. replacement.
            // Float history depth may not be blendable on native WebGPU.
            if (ppl.device.gfxAPI === API.WEBGPU) {
                state.temporalDepthMaterial.overridePipelineStates({ blendState: { targets: [{ blend: false }] } }, 0);
            }
        }
        state.temporalMaterial ??= new MaterialInstance({ parent: this.temporalBase! });
        const depth = state.temporalDepthMaterial;
        depth.setProperty('airTemporalOptions', new Vec4(1, 0, 0, 0));
        depth.setProperty('motionMaskTex', black);
        depth.setProperty('airPrevDepthTex', black);
        depth.setProperty('airObjectMotionTex', black);
        passContext.clearFlag = ClearFlagBit.COLOR;
        Vec4.set(passContext.clearColor, 0, 0, 0, 1);
        passContext.material = depth;
        passContext
            .updatePassViewPort()
            .addRenderPass('DeferredTAA0', `CameraTAAUDepth${cameraID}`)
            .setPassInput(input, 'inputTexture')
            .setPassInput(passContext.depthSlotName, 'depthTex')
            .setPassInput(input, 'taaPrevTexture')
            .addRasterView(this.temporalDepthName(state, next), state.temporalDepthFormat, true, ResourceResidency.PERSISTENT)
            .blitScreen(0)
            .version();

        let rigidMode = 0;
        if (setting.trackedRigidMotion.size || state.rigidMotion) {
            state.rigidMotion ??= new TAARigidMotion();
            rigidMode = state.rigidMotion.prepare(setting.trackedRigidMotion, camera, state.width, state.height, state.valid);
        }
        const authored = setting.motionVectorTexture?.getGFXTexture();
        const motionValid = !!authored && authored.width === state.width && authored.height === state.height
            && (authored.format === Format.RGBA16F || authored.format === Format.RGBA32F);
        let automatic: Texture | undefined;
        if (!motionValid && setting.autoRigidMotion) {
            if (ppl.device.gfxAPI === API.WEBGPU) {
                state.autoRigidMotion ??= new TAAAutoRigidMotion();
                automatic = state.autoRigidMotion.prepare(ppl.device as WebGPUDevice, camera, state.width, state.height, state.valid,
                    state.previous, state.previousProjInv, state.offset, state.previousOffset);
                state.autoRigidMotionReason = automatic ? 'native rigid raster' : state.autoRigidMotion.reason;
            } else state.autoRigidMotionReason = 'native WebGPU rigid raster required';
            // An unsupported producer is not a trustworthy history input.
            if (!automatic) state.valid = false;
        } else {
            state.autoRigidMotionReason = motionValid ? 'authored motion takes priority' : '';
            if (state.autoRigidMotion) {
                state.temporalMaterial.setProperty('airObjectMotionTex', black);
                state.autoRigidMotion.destroy(); state.autoRigidMotion = undefined;
            }
        }
        const material = state.temporalMaterial;
        material.setProperty('airTemporalOptions', new Vec4(0, setting.reconstructionFilter === 'lanczos2' ? 1 : 0, motionValid ? 1 : automatic ? 2 : 0, 0));
        material.setProperty('airPrevDepthTex', priorDepth ?? black);
        material.setProperty('airObjectMotionTex', motionValid ? authored! : automatic ?? black);
        material.setProperty('motionMaskTex', rigidMode ? state.rigidMotion!.texture! : black);
        material.setProperty('inputViewPort', new Vec4(state.previousOffset.x, state.previousOffset.y, 0, 0));
        material.setProperty('taaParams1', new Vec4(state.offset.x, state.offset.y, state.valid ? setting.feedback : 0, rigidMode));
        material.setProperty('taaTextureSize', new Vec4(1 / state.width, 1 / state.height, 1 / state.nativeWidth, 1 / state.nativeHeight));
        material.setProperty('taaPrevViewProj', state.valid ? state.previous.clone() : camera.matViewProj.clone());
        material.setProperty('airPrevProjInv', state.valid ? state.previousProjInv.clone() : camera.matProjInv.clone());
        passContext.material = material;
        passContext.viewport.width = state.nativeWidth;
        passContext.viewport.height = state.nativeHeight;
        passContext.shadingScale = 1;
        passContext.temporalUpscaled = true;
        passContext
            .updatePassViewPort()
            .addRenderPass(`DeferredTAA${next}`, `CameraTAAUResolve${cameraID}`)
            .setPassInput(input, 'inputTexture')
            .setPassInput(passContext.depthSlotName, 'depthTex')
            .setPassInput(state.valid ? this.historyName(state, previous) : input, 'taaPrevTexture')
            .addRasterView(this.historyName(state, next), Format.RGBA16F, true, ResourceResidency.PERSISTENT)
            .blitScreen(0)
            .version();
        state.output = next;
        state.previous.set(camera.matViewProj);
        state.previousProjInv.set(camera.matProjInv);
        state.previousOffset.set(state.offset);
        state.valid = true;
    }

    public render (camera: Camera, ppl: Pipeline): void {
        const state = this.histories.get(camera)!;
        if (state.temporalUpscale) { this.renderTemporal(camera, ppl, state); return; }
        const cameraID = getCameraUniqueID(camera);
        const setting = this.setting;
        passContext.clearFlag = ClearFlagBit.COLOR;
        Vec4.set(passContext.clearColor, 0, 0, 0, 1);
        passContext.updatePassViewPort();
        const { width, height } = passContext.passViewport;

        const taaMask = camera.node.getComponent(TAAMask);
        const mask = taaMask?.enabledInHierarchy ? taaMask.mask : undefined;
        const black = builtinResMgr.get('black-texture') as Texture2D;
        const tracked = setting.trackedRigidMotion;
        const viewport = camera.viewport;
        let rigidMode = 0;
        if ((tracked?.size || state.rigidMotion) && !mask && !EDITOR
            && ppl.device.gfxAPI === API.WEBGL2 && viewport.x === 0 && viewport.y === 0
            && viewport.width === 1 && viewport.height === 1 && this.supportsStockVariant()) {
            state.rigidMotion ??= new TAARigidMotion();
            rigidMode = state.rigidMotion.prepare(tracked, camera, width, height, state.valid);
        } else {
            state.rigidMotion?.reset();
        }
        let material: Material;
        if (mask || rigidMode) {
            if (!state.maskMaterial) {
                state.maskMaterial = new MaterialInstance({ parent: this.material });
                state.maskMaterial.recompileShaders({ USE_TAA_MASK: !EDITOR });
            }
            material = state.maskMaterial;
        } else {
            if (!state.material) state.material = new MaterialInstance({ parent: this.material });
            material = state.material;
            state.maskMaterial?.setProperty('motionMaskTex', black);
        }
        material.setProperty('motionMaskTex', mask ?? (rigidMode ? state.rigidMotion!.texture! : black));
        material.setProperty('taaParams1', state.params.set(state.offset.x, state.offset.y, state.valid ? setting.feedback : 0, rigidMode));
        material.setProperty('taaTextureSize', state.size.set(1 / width, 1 / height, 1 / width, 1 / height));
        // Keep the bound matrix unchanged until this camera's next graph build.
        material.setProperty('taaPrevViewProj', state.valid ? state.previous.clone() : camera.matViewProj.clone());

        passContext.material = material;
        const blendedInput = this.lastPass!.slotName(camera, 0);
        const input = state.isolateTransparent ? this.opaqueSnapshot(state) : blendedInput;
        const history = state.valid ? this.historyName(state, state.output) : input;
        state.output = state.valid ? 1 - state.output : 0;
        passContext
            .addRenderPass(`DeferredTAA${state.output}`, `CameraTAAPass${cameraID}`)
            .setPassInput(input, 'inputTexture')
            .setPassInput(passContext.depthSlotName, 'depthTex')
            .setPassInput(history, 'taaPrevTexture')
            .addRasterView(this.historyName(state, state.output), Format.RGBA16F, true, ResourceResidency.PERSISTENT)
            .blitScreen(0)
            .version();
        if (state.isolateTransparent) {
            if (!state.compositeMaterial) state.compositeMaterial = new MaterialInstance({ parent: this.material });
            const composite = state.compositeMaterial;
            composite.setProperty('taaParams1', new Vec4(state.offset.x, state.offset.y, 0, 1));
            passContext.material = composite;
            passContext
                .addRenderPass('DeferredTAA0', `CameraTAAComposite${cameraID}`)
                .setPassInput(blendedInput, 'inputTexture')
                .setPassInput(input, 'depthTex')
                .setPassInput(this.historyName(state, state.output), 'taaPrevTexture')
                .addRasterView(this.compositeName(state), Format.RGBA16F)
                .blitScreen(0)
                .version();
        }
        state.previous.set(camera.matViewProj);
        state.valid = true;
    }
}
