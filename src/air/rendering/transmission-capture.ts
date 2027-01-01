/*
 Copyright (c) 2026-2027 oahc09@gmail.com

 Permission is hereby granted, free of charge, to any person obtaining a copy
 of this software and associated documentation files (the "Software"), to deal
 in the Software without restriction, including without limitation the rights
 to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 copies of the Software, and to permit persons to whom the Software is
 furnished to do so, subject to the following conditions:

 The above copyright notice and this permission notice shall be included in
 all copies or substantial portions of the Software.

 THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 THE SOFTWARE.
*/
/**
 * T6 scene-color transmission pipeline (two-camera, air layer only; the forward render loop is
 * untouched for ordinary cameras, with capture-only native submodel filtering).
 *
 * A lower-priority offscreen camera renders opaque submodels into a RenderTexture.
 * Capture-specific draw-queue filtering excludes transmitting and ordinary blended
 * surfaces even when a renderer contains both opaque and transmitting slots; the main camera (higher priority) then draws the
 * transmission meshes sampling that scene color with a normal/ior refracted offset, with
 * Beer-Lambert absorption from KHR_materials_volume and RGB channel dispersion.
 *
 * The capability is armed for a WebGL2 capture or the explicit single-view WebGPU experiment; while unarmed the
 * three extensions report `device-dependent`, so a required file fails cleanly instead of
 * rendering an opaque surface and pretending to support transmission (project + Khronos rule).
 */
import { ccclass } from 'cc.decorator';
import { Component } from '../../cocos/scene-graph/component';
import { Node } from '../../cocos/scene-graph/node';
import { Layers } from '../../cocos/scene-graph/layers';
import { Camera } from '../../cocos/misc/camera-component';
import { API, deviceManager, Format, FormatFeatureBit } from '../../cocos/gfx';
import { builtinResMgr } from '../../cocos/asset/asset-manager/builtin-res-mgr';
import { TextureBase } from '../../cocos/asset/assets/texture-base';
import { AirRenderTarget, createAirRenderTarget } from './render-target';
import { RenderTexture } from '../../cocos/asset/assets/render-texture';
import { Material } from '../../cocos/asset/assets/material';
import { MeshRenderer } from '../../cocos/3d/framework/mesh-renderer';
import { Vec4 } from '../../cocos/core/math';
import { director } from '../../cocos/game/director';
import type { WebGPUDevice } from '../../cocos/gfx/webgpu/webgpu-device';
import { beginAirTransmissionDescriptorScope, setAirTransmissionCaptureCamera, setAirTransmissionMainViewBinder, setAirTransmissionRuntimeProperty, clearAirTransmissionRuntimeProperties } from './transmission-pass-filter';
import { AirTransmissionViewDescriptor } from './transmission-view-descriptor';
import type { Pass } from '../../cocos/render-scene/core/pass';
import { setTransmissionPipelineAvailable } from '../assets/gltf/material/transmission-capability';

/** Reserved fast-path layer for wholly transmitting renderers. Mixed slots retain the original layer. */
export const TRANSMISSION_LAYER = 1 << 26;

const active = new Set<AirTransmissionCapture>();
const experimentalWebGPUViews = new WeakSet<AirTransmissionCapture>();
const experimentalWebGPUMultiViews = new WeakSet<AirTransmissionCapture>();

function captureDeviceCapable(capture: AirTransmissionCapture): boolean {
    if (webgl2Capable()) return true;
    const device = deviceManager.gfxDevice;
    const required = FormatFeatureBit.RENDER_TARGET | FormatFeatureBit.SAMPLED_TEXTURE;
    return experimentalWebGPUViews.has(capture) && device?.gfxAPI === API.WEBGPU
        && !(device as WebGPUDevice).isLost && !!(device as WebGPUDevice).nativeDevice
        && !!director.root?.usesCustomPipeline && (device.getFormatFeatures(Format.RGBA8) & required) === required;
}

function refreshTransmissionCapability (): void {
    const armed = [...active].some((capture) => captureDeviceCapable(capture) && capture.enabledInHierarchy
        && !!capture.mainCamera && !!capture.sceneColor?.isValid);
    setTransmissionPipelineAvailable(armed, armed ? 'scene-color capture active' : 'no active transmission capture');
}
interface TransmissionSlotState { material: Material; sceneColor: unknown; sceneInfo: unknown; optics: unknown; }
export interface AirTransmissionOptics {
    /** Project the refracted ray endpoint instead of adding a view-space UV offset. */
    projected?: boolean;
    /** Opt in to a same-frame, roughness-selected filterable scene color mip chain. */
    roughnessMipmaps?: boolean;
    /** Experimental Custom WebGPU full-viewport, single native camera capture.
     * Deferred multi-view rebinding, projected optics and mip chains remain unsupported. */
    experimentalWebGPUSingleView?: boolean;
    /** Experimental same-scene registered Custom WebGPU views with immutable
     * per-view material descriptors; plain perspective, no projected/mip optics. */
    experimentalWebGPUMultiView?: boolean;
}
interface TransmissionOwner {
    capture: AirTransmissionCapture;
    originalLayer: number;
    addedLayer: boolean;
    readonly slots: Map<number, TransmissionSlotState>;
}
/** Renderer ownership and the material values that must be restored when capture stops. */
const owned = new WeakMap<MeshRenderer, TransmissionOwner>();

/**
 * True when a material's compiled variant actually enables USE_AIR_TRANSMISSION. The
 * `airTransmission` UBO member exists on EVERY physical material (stable superset layout), so a
 * non-zero handle cannot distinguish transmission — the pass define is the reliable signal.
 */
export function isTransmissionMaterial (material: Material | null): boolean {
    if (!material) { return false; }
    for (const pass of material.passes) {
        const defines = (pass as unknown as { defines?: Record<string, unknown> }).defines;
        if (defines && defines.USE_AIR_TRANSMISSION) { return true; }
    }
    return false;
}

/** Material slots whose compiled variant actually enables transmission. */
function transmissionMaterialSlots (renderer: MeshRenderer): number[] {
    const result: number[] = [];
    const count = renderer.model?.subModels.length || renderer.mesh?.renderingSubMeshes.length || renderer.sharedMaterials.length;
    for (let slot = 0; slot < count; ++slot) {
        if (isTransmissionMaterial(renderer.getRenderMaterial(slot))) { result.push(slot); }
    }
    return result;
}

function webgl2Capable (): boolean {
    const device = deviceManager.gfxDevice;
    return !!device && device.gfxAPI === API.WEBGL2;
}

/**
 * Add to a node in the scene (one per main camera) and assign `mainCamera` before enabling.
 * While enabled on a capable device, transmission/volume/dispersion report 'supported'.
 */
@ccclass('air.AirTransmissionCapture')
export class AirTransmissionCapture extends Component {
    private _main: Camera | null = null;
    private _optics = 0;
    private _target: AirRenderTarget | null = null;

    /** Configure before assigning mainCamera. Legacy optical behavior remains the default. */
    public configureOptics(options: AirTransmissionOptics): void {
        if (this._main || this._off) throw new Error('[AIR_E_TRANSMISSION_OPTICS] configure before assigning mainCamera');
        if (!options || Object.keys(options).some((key) => !['projected', 'roughnessMipmaps', 'experimentalWebGPUSingleView', 'experimentalWebGPUMultiView'].includes(key))
            || Object.values(options).some((value) => typeof value !== 'boolean'))
            throw new Error('[AIR_E_TRANSMISSION_OPTICS] expected supported optical option booleans');
        if (options.experimentalWebGPUSingleView && options.experimentalWebGPUMultiView) {
            throw new Error('[AIR_E_TRANSMISSION_WEBGPU_VIEW] choose one experimental WebGPU view mode');
        }
        if ((options.experimentalWebGPUSingleView || options.experimentalWebGPUMultiView) && (options.projected || options.roughnessMipmaps)) {
            throw new Error('[AIR_E_TRANSMISSION_WEBGPU_VIEW] experimental WebGPU does not support projected/mip optics');
        }
        if (options.experimentalWebGPUMultiView) experimentalWebGPUMultiViews.add(this);
        else experimentalWebGPUMultiViews.delete(this);
        if (options.experimentalWebGPUSingleView || options.experimentalWebGPUMultiView) experimentalWebGPUViews.add(this);
        else experimentalWebGPUViews.delete(this);
        this._optics = Number(options.projected ?? false) + 2 * Number(options.roughnessMipmaps ?? false);
    }

    /** The on-screen camera that draws the transmission meshes. Assigning arms the capture
     * even when the component enabled earlier (node activation ordering in Code First apps). */
    public get mainCamera (): Camera | null { return this._main; }
    public set mainCamera (value: Camera | null) {
        if (value === this._main) return;
        if (value) {
            this._assertCameraScene(value);
            if (this.enabledInHierarchy) {
                // A registered duplicate main is a more precise ownership
                // error than the secondary overlap guard. Keep the existing
                // single-view/default diagnostic ordering unchanged.
                if (experimentalWebGPUMultiViews.has(this)) {
                    this._assertUniqueMain(value);
                    this._assertOpticsCamera(value);
                } else {
                    this._assertOpticsCamera(value);
                    this._assertUniqueMain(value);
                }
            }
        }
        const previous = this._main;
        // Detach the previous rendered instances before retiring their borrowed RT,
        // even if the component stays enabled. Preserve unrelated visibility edits.
        this._releaseBindings(true);
        this._restoreMainVisibility(previous);
        this._teardown();
        this._main = value;
        try {
            if (value && this.enabledInHierarchy) this._ensure();
        } catch (error) {
            // Invalid mode/scene was rejected before releasing the old target.
            // For allocation failure, re-establish the previous recipe instead
            // of retaining references to a retired resource.
            this._teardown();
            this._main = previous;
            if (previous && this.enabledInHierarchy) this._ensure();
            refreshTransmissionCapability();
            throw error;
        }
        refreshTransmissionCapability();
    }

    private _off: Camera | null = null;
    private _offNode: Node | null = null;
    private _rt: RenderTexture | null = null;
    private _w = 0;
    private _h = 0;
    private _bound: MeshRenderer[] = [];
    private _prevVisibility: number | null = null;
    private readonly _viewDescriptors = new Map<Pass, AirTransmissionViewDescriptor>();

    get sceneColor (): RenderTexture | null { return this._target?.renderTexture ?? this._rt; }
    /** Borrow the currently sampled native texture; mipmapped when requested. */
    get sampledSceneColor(): TextureBase | null { return this._target?.texture ?? this._rt; }

    private _assertUniqueMain(camera: Camera): void {
        for (const capture of active) {
            if (capture !== this && capture.enabledInHierarchy && capture.mainCamera
                && capture.node.scene === this.node.scene && deviceManager.gfxDevice?.gfxAPI === API.WEBGPU
                && (experimentalWebGPUViews.has(capture) || experimentalWebGPUViews.has(this))
                && !(experimentalWebGPUMultiViews.has(capture) && experimentalWebGPUMultiViews.has(this))) {
                throw new Error('[AIR_E_TRANSMISSION_WEBGPU_VIEW] deferred same-scene multiple captures are unsupported');
            }
            if (capture !== this && capture.enabledInHierarchy && capture.mainCamera === camera) {
                throw new Error('AirTransmissionCapture: only one capture per main camera is supported');
            }
        }
    }

    private _activeSceneViews(): AirTransmissionCapture[] {
        return [...active].filter(capture => capture.enabledInHierarchy && capture.node.scene === this.node.scene
            && !!capture.mainCamera && !!capture.sceneColor?.isValid);
    }

    private _retireViewDescriptors(): void {
        for (const descriptor of this._viewDescriptors.values()) descriptor.destroy();
        this._viewDescriptors.clear();
    }

    private _beginDeferredMultiView(): (() => void) | undefined {
        const target = this.sampledSceneColor;
        const texture = target?.getGFXTexture();
        const device = deviceManager.gfxDevice;
        if (!target || !texture || !device || this._w <= 0 || this._h <= 0) {
            throw new Error('[AIR_E_TRANSMISSION_WEBGPU_VIEW] missing current native capture');
        }
        const live = new Set<Pass>();
        for (const owner of this._activeSceneViews()) {
            for (const renderer of owner._bound) {
                if (!renderer.isValid || !renderer.enabledInHierarchy) continue;
                const record = owned.get(renderer);
                if (record?.capture !== owner) continue;
                for (const state of record.slots.values()) {
                    if (!state.material.isValid) continue;
                    for (const pass of state.material.passes) if (pass.defines.USE_AIR_TRANSMISSION) {
                        if (pass.defines.USE_INSTANCING) throw new Error('[AIR_E_TRANSMISSION_WEBGPU_VIEW] instanced transmission is unsupported');
                        live.add(pass);
                    }
                }
            }
        }
        for (const [pass, descriptor] of this._viewDescriptors) {
            if (!live.has(pass) || !descriptor.matches()) {
                descriptor.destroy();
                this._viewDescriptors.delete(pass);
            }
        }
        return beginAirTransmissionDescriptorScope((pass) => {
            if (!live.has(pass)) throw new Error('[AIR_E_TRANSMISSION_WEBGPU_VIEW] unowned transmission draw');
            let snapshot = this._viewDescriptors.get(pass);
            if (!snapshot) {
                snapshot = new AirTransmissionViewDescriptor(pass, device);
                this._viewDescriptors.set(pass, snapshot);
            }
            return snapshot.update(director.getTotalFrames(), texture, device.getSampler(target.getSamplerInfo()), this._w, this._h);
        });
    }

    /** Scope the existing live material instances to the actual drawing camera.
     * GL's primary command buffer binds and draws immediately; never use this
     * mutable binding scheme for a deferred-submission backend such as WebGPU. */
    private _beginMainView(): (() => void) | undefined {
        if (!webgl2Capable()) {
            return experimentalWebGPUMultiViews.has(this) ? this._beginDeferredMultiView() : undefined;
        }
        const views = this._activeSceneViews();
        if (views.length < 2 || !this.sampledSceneColor) return undefined;
        const info = new Vec4(this._w, this._h, 1 / Math.max(this._w, 1), 1 / Math.max(this._h, 1));
        const restores: (() => void)[] = [];
        const restore = () => { for (let i = restores.length - 1; i >= 0; --i) restores[i](); };
        try {
            for (const owner of views) {
                // The actual instance is already bound to its owning capture.
                if (owner === this) continue;
                for (const renderer of owner._bound) {
                    if (!renderer.isValid || !renderer.enabledInHierarchy) continue;
                    const record = owned.get(renderer);
                    if (record?.capture !== owner) continue;
                    for (const state of record.slots.values()) {
                        const material = state.material;
                        if (!material.isValid || !isTransmissionMaterial(material)) continue;
                        const previousTexture = material.getProperty('cc_sceneColorTex');
                        const previousInfo = material.getProperty('airSceneColorInfo');
                        const previousOptics = material.getProperty('airTransmissionOptics');
                        const flush = () => { for (const pass of material.passes) pass.update(); };
                        restores.push(() => {
                            setAirTransmissionRuntimeProperty(material, 'cc_sceneColorTex', previousTexture as never);
                            setAirTransmissionRuntimeProperty(material, 'airSceneColorInfo', previousInfo as never);
                            setAirTransmissionRuntimeProperty(material, 'airTransmissionOptics', (previousOptics ?? new Vec4(0, 1, 1, 1)) as never);
                            flush();
                        });
                        setAirTransmissionRuntimeProperty(material, 'cc_sceneColorTex', this.sampledSceneColor);
                        setAirTransmissionRuntimeProperty(material, 'airSceneColorInfo', info);
                        const scale = renderer.node.worldScale;
                        setAirTransmissionRuntimeProperty(material, 'airTransmissionOptics', (this._optics
                            ? new Vec4(this._optics, Math.abs(scale.x), Math.abs(scale.y), Math.abs(scale.z))
                            : state.optics ?? new Vec4(0, 1, 1, 1)) as never);
                        flush();
                    }
                }
            }
        } catch (error) {
            restore();
            throw error;
        }
        return restores.length ? restore : undefined;
    }

    private _registerMainView(): void {
        if (this._main && this._off && this.enabledInHierarchy) {
            setAirTransmissionMainViewBinder(this._main.camera, () => this._beginMainView());
        }
    }

    private _assertCameraScene (camera: Camera): void {
        const scene = this.node?.scene;
        if (scene && camera.node?.scene && camera.node.scene !== scene) {
            throw new Error('[AIR_E_TRANSMISSION_CAMERA_SCENE] main camera and capture must share a scene');
        }
    }

    private _restoreMainVisibility (camera: Camera | null): void {
        if (camera && this._prevVisibility !== null) {
            camera.visibility = (camera.visibility & ~TRANSMISSION_LAYER) | (this._prevVisibility & TRANSMISSION_LAYER);
        }
        this._prevVisibility = null;
    }

    public onEnable (): void {
        if (this._main) { this._assertCameraScene(this._main); this._assertUniqueMain(this._main); }
        this._ensure();
        active.add(this);
        this._registerMainView();
        if (this._off) {
            this._off.enabled = true;
            setAirTransmissionCaptureCamera(this._off.camera, true);
        }
        refreshTransmissionCapability();
    }

    public onDisable (): void {
        active.delete(this);
        setAirTransmissionMainViewBinder(this._main?.camera);
        // Stop the offscreen pass and put every mutated piece of appearance state back exactly
        // as found: node layers, main-camera visibility, and the rendered instances' textures.
        if (this._off) {
            setAirTransmissionCaptureCamera(this._off.camera, false);
            this._off.enabled = false;
        }
        this._releaseBindings(true);
        this._restoreMainVisibility(this._main);
        refreshTransmissionCapability();
    }

    public onDestroy (): void {
        active.delete(this);
        setAirTransmissionMainViewBinder(this._main?.camera);
        this._releaseBindings(true); // restore textures BEFORE the RenderTexture is destroyed
        this._restoreMainVisibility(this._main);
        this._teardown();
        refreshTransmissionCapability();
    }

    public lateUpdate (): void {
        const main = this.mainCamera;
        if (!main) return;
        if (!main.isValid || main.node.scene !== this.node.scene) {
            this.mainCamera = null;
            return;
        }
        if (!this._off) this._ensure();
        if (!this._off || !this._rt) return;
        try {
            this._assertOpticsCamera(main);
        } catch (error) {
            // A newly introduced overlapping view must not keep the old mutable
            // texture bound on a deferred backend even if the host catches errors.
            if (experimentalWebGPUViews.has(this)) this.enabled = false;
            throw error;
        }
        this._registerMainView();
        setAirTransmissionCaptureCamera(this._off.camera, true);
        // Reclassify before binding, so newly adopted or reparented live consumers
        // see the current capture in this very frame, not the next lateUpdate.
        this._rescan(main);
        const mw = main.camera.window;
        const w = mw ? mw.width : 0;
        const h = mw ? mw.height : 0;
        if (w > 0 && h > 0 && (w !== this._w || h !== this._h)) {
            if (this._target) { this._target.resize(w, h); this._rt = this._target.renderTexture; }
            else this._rt.resize(w, h);
            this._w = w; this._h = h;
        }
        // Bind the live scene color + inverse dimensions into every transmission renderer's
        // *rendered* material instance (renderer.getMaterialInstance) — the object actually
        // drawn — for the renderers this capture owns. Ownership prevents another capture from
        // clobbering the same renderer's texture, and the rendered instance (not the shared
        // template) is what the model bound, so the update is observable.
        const info = new Vec4(this._w, this._h, 1 / Math.max(this._w, 1), 1 / Math.max(this._h, 1));
        for (const renderer of this._bound) {
            if (!renderer.isValid) { continue; }
            // Bind only slots whose material enables transmission (macro-level check);
            // iterate past the last slot to handle models with many primitives.
            const record = owned.get(renderer);
            if (!record || record.capture !== this) { continue; }
            if (renderer.node.scene !== this.node.scene || !renderer.enabledInHierarchy) {
                this._releaseRenderer(renderer, true);
                continue;
            }
            const slots = transmissionMaterialSlots(renderer);
            if (!slots.length) {
                // A formerly transmissive renderer must rejoin the opaque scene-color pass.
                this._releaseRenderer(renderer, true);
                continue;
            }
            for (const [slot, state] of record.slots) {
                if (!slots.includes(slot)) {
                    this._restoreSlot(state);
                    record.slots.delete(slot);
                }
            }
            for (const slot of slots) {
                const material = renderer.getMaterialInstance(slot);
                if (!material) { continue; }
                const saved = record.slots.get(slot);
                if (saved?.material !== material) {
                    // setSharedMaterial may replace the rendered instance without changing the slot.
                    if (saved) { this._restoreSlot(saved); }
                    record.slots.set(slot, {
                        material,
                        sceneColor: material.getProperty('cc_sceneColorTex'),
                        sceneInfo: material.getProperty('airSceneColorInfo'),
                        optics: material.getProperty('airTransmissionOptics'),
                    });
                }
                setAirTransmissionRuntimeProperty(material, 'cc_sceneColorTex', this.sampledSceneColor);
                if (this._optics) {
                    const scale = renderer.node.worldScale;
                    setAirTransmissionRuntimeProperty(material, 'airTransmissionOptics',
                        new Vec4(this._optics, Math.abs(scale.x), Math.abs(scale.y), Math.abs(scale.z)));
                }
                setAirTransmissionRuntimeProperty(material, 'airSceneColorInfo', info);
            }
        }
        this._bound = this._bound.filter((renderer) => renderer.isValid && owned.get(renderer)?.capture === this);
        const offNode = this._offNode;
        const mainNode = main.node;
        if (offNode && mainNode) {
            offNode.setWorldPosition(mainNode.worldPosition);
            offNode.setWorldRotation(mainNode.worldRotation);
        }
        this._syncCameraSettings(main, this._off);
    }

    /** Adopt any transmission renderer in the scene not already owned by another capture. */
    private _rescan (main: Camera): void {
        const scene = this.node && this.node.scene;
        if (!scene) { return; }
        const multiview = experimentalWebGPUMultiViews.has(this) || this._activeSceneViews().length > 1;
        if (multiview) this._restoreMainVisibility(main);
        for (const renderer of scene.getComponentsInChildren(MeshRenderer)) {
            const node = renderer.node;
            if (!node) { continue; }
            if (!renderer.isValid || !renderer.enabledInHierarchy || node.scene !== scene) continue;
            // Read the actual rendered variant, not the shared asset template.
            const slots = transmissionMaterialSlots(renderer);
            if (slots.length === 0) continue;
            let owner = owned.get(renderer);
            if (owner && owner.capture !== this) {
                // A renderer may reparent to a different scene between cameras.
                // Release stale ownership before adoption, without stealing a live owner.
                if (owner.capture.node.scene === scene && owner.capture.enabledInHierarchy) continue;
                owner.capture._releaseRenderer(renderer, true);
                owner = undefined;
            }
            if (!owner) {
                owner = { capture: this, originalLayer: node.layer, addedLayer: false, slots: new Map() };
                owned.set(renderer, owner);
            }
            const count = renderer.model?.subModels.length || renderer.mesh?.renderingSubMeshes.length || renderer.sharedMaterials.length;
            if (!multiview && slots.length === count) {
                if (!(node.layer & TRANSMISSION_LAYER)) {
                    node.layer |= TRANSMISSION_LAYER;
                    owner.addedLayer = true;
                }
                if (this._prevVisibility === null) this._prevVisibility = main.visibility;
                main.visibility |= TRANSMISSION_LAYER;
            } else if (owner.addedLayer) {
                // Whole-node exclusion is invalid for a mixed material renderer.
                // The native draw queue filters only its transmitting/transparent submodels.
                node.layer &= ~TRANSMISSION_LAYER;
                owner.addedLayer = false;
            }
            if (this._bound.indexOf(renderer) < 0) this._bound.push(renderer);
        }
    }

    private _restoreSlot (state: TransmissionSlotState): void {
        clearAirTransmissionRuntimeProperties(state.material);
        if (!state.material.isValid) { return; }
        const texture = state.sceneColor ?? builtinResMgr.get('default-texture');
        state.material.setProperty('cc_sceneColorTex', texture as never);
        state.material.setProperty('airSceneColorInfo', (state.sceneInfo ?? new Vec4(1, 1, 1, 1)) as never);
        if (this._optics) { state.material.setProperty('airTransmissionOptics', (state.optics ?? new Vec4(0, 1, 1, 1)) as never); }
    }

    /** Release only a renderer owned by this capture, restoring the exact recorded instances. */
    private _releaseRenderer (renderer: MeshRenderer, restore: boolean): void {
        const record = owned.get(renderer);
        if (!record || record.capture !== this) { return; }
        owned.delete(renderer);
        if (!renderer.isValid) { return; }
        if (restore && renderer.node && record.addedLayer) { renderer.node.layer &= ~TRANSMISSION_LAYER; }
        for (const state of record.slots.values()) { this._restoreSlot(state); }
    }

    private _releaseBindings (restore: boolean): void {
        this._retireViewDescriptors();
        for (const renderer of this._bound) { this._releaseRenderer(renderer, restore); }
        this._bound.length = 0;
    }

    private _syncCameraSettings (main: Camera, off: Camera): void {
        if (off.priority !== main.priority - 1) off.priority = main.priority - 1;
        if (off.projection !== main.projection) off.projection = main.projection;
        if (off.fovAxis !== main.fovAxis) off.fovAxis = main.fovAxis;
        if (off.fov !== main.fov) off.fov = main.fov;
        if (off.orthoHeight !== main.orthoHeight) off.orthoHeight = main.orthoHeight;
        const rect = main.rect;
        const previous = off.rect;
        if (previous.x !== rect.x || previous.y !== rect.y || previous.width !== rect.width || previous.height !== rect.height) {
            off.rect = rect.clone();
        }
        if (off.aperture !== main.aperture) off.aperture = main.aperture;
        if (off.shutter !== main.shutter) off.shutter = main.shutter;
        if (off.iso !== main.iso) off.iso = main.iso;
        if (this._optics) {
            off.clearColor = main.clearColor;
            off.clearFlags = main.clearFlags;
        }
        if (off.near !== main.near) off.near = main.near;
        if (off.far !== main.far) off.far = main.far;
        const visibility = main.visibility & ~TRANSMISSION_LAYER;
        if (off.visibility !== visibility) off.visibility = visibility;
    }

    private _assertOpticsCamera(main: Camera): void {
        if (experimentalWebGPUViews.has(this)) {
            const { x, y, width, height } = main.rect;
            if (!captureDeviceCapable(this) || deviceManager.gfxDevice?.gfxAPI !== API.WEBGPU
                || main.projection !== Camera.ProjectionType.PERSPECTIVE || x !== 0 || y !== 0 || width !== 1 || height !== 1) {
                throw new Error('[AIR_E_TRANSMISSION_WEBGPU_VIEW] experimental capture needs a full-viewport Custom WebGPU perspective camera');
            }
            // Shared material values are not safe across other deferred views.
            // Until immutable per-view descriptor snapshots are available, fail closed.
            const camera = main.camera;
            const supportedPeer = (view: NonNullable<typeof camera>): boolean => {
                if (!experimentalWebGPUMultiViews.has(this)) return false;
                return [...active].some(capture => capture !== this && experimentalWebGPUMultiViews.has(capture)
                    && capture.enabledInHierarchy && capture.node.scene === this.node.scene
                    && (capture.mainCamera?.camera === view || capture._off?.camera === view));
            };
            if (camera?.scene?.cameras.some((view) => view.enabled && view !== camera && view !== this._off?.camera
                && (view.visibility & camera.visibility) !== 0 && !supportedPeer(view))) {
                throw new Error('[AIR_E_TRANSMISSION_WEBGPU_VIEW] overlapping deferred camera is unsupported');
            }
        }
        if (!this._optics) return;
        const { x, y, width, height } = main.rect;
        if (!webgl2Capable() || main.projection !== Camera.ProjectionType.PERSPECTIVE
            || x !== 0 || y !== 0 || width !== 1 || height !== 1)
            throw new Error('[AIR_E_TRANSMISSION_OPTICS] opt-in capture needs a full-viewport WebGL2 perspective camera');
    }
    private _ensure (): void {
        if (this._off) { return; }
        const scene = this.node && this.node.scene;
        const main = this._main;
        if (!scene || !main || !main.camera) { return; }
        this._assertCameraScene(main);
        this._assertOpticsCamera(main);
        const mw = main.camera.window;
        const width = Math.max(mw ? mw.width : 1, 1), height = Math.max(mw ? mw.height : 1, 1);
        if (this._optics >= 2) {
            this._target = createAirRenderTarget({ width, height, filter: 'linear', colorMipmaps: true });
        }
        const node = new Node('AirTransmissionCapture');
        scene.addChild(node);
        this._offNode = node;
        const rt = this._target?.renderTexture ?? new RenderTexture();
        if (!this._target) rt.initialize({ width, height });
        this._rt = rt;
        this._w = rt.width; this._h = rt.height;
        const off = node.addComponent(Camera);
        if (this._target) this._target.attachCamera(off);
        else off.targetTexture = rt;
        off.clearFlags = Camera.ClearFlag.SOLID_COLOR;
        this._syncCameraSettings(main, off);
        this._off = off;
        this._registerMainView();
        setAirTransmissionCaptureCamera(off.camera, this.enabledInHierarchy);
        // Arm immediately once the offscreen target exists; material builders read the
        // capability at parse time (before any lateUpdate has run).
        if (captureDeviceCapable(this)) { setTransmissionPipelineAvailable(true, 'scene-color capture active'); }
    }

    private _teardown (): void {
        setAirTransmissionMainViewBinder(this._main?.camera);
        const off = this._off;
        if (off) {
            setAirTransmissionCaptureCamera(off.camera, false);
            off.enabled = false;
            off.targetTexture = null;
        }
        this._off = null;
        if (this._offNode && this._offNode.isValid) { this._offNode.destroy(); }
        this._offNode = null;
        if (this._target) this._target.dispose();
        else if (this._rt && this._rt.isValid) { this._rt.destroy(); }
        this._target = null;
        this._rt = null;
        this._w = 0;
        this._h = 0;
    }
}

export const defaultTransmissionVisibility = Layers.Enum.ALL as number;
