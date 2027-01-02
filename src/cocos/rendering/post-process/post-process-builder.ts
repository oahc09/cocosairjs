import { EDITOR } from 'internal:constants';

import { Camera, CameraProjection, CameraUsage } from '../../render-scene/scene';
import { PipelineBuilder, Pipeline } from '../custom/pipeline';

import { passContext } from './utils/pass-context';
import { registerAirOpaqueDepth } from '../../../air/rendering/volumetric-opaque-depth';
import { ForwardFinalPass } from './passes/forward-final-pass';
import { getCameraUniqueID } from '../custom/define';

import { BasePass } from './passes/base-pass';
import { ForwardPass } from './passes/forward-pass';
import { TAAPass } from './passes/taa-pass';
import { FSRPass } from './passes/fsr-pass';
import { BlitScreenPass } from './passes/blit-screen-pass';

import { ShadowPass } from './passes/shadow-pass';
import { HBAOPass } from './passes/hbao-pass';
import { PostProcess } from './components/post-process';
import { director } from '../../game';

import { Camera as CameraComponent } from '../../misc';
import { BloomPass, ColorGradingPass, DofPass, FloatOutputProcessPass, ForwardTransparencyPass,
    ForwardTransparencySimplePass, FxaaPass, PostFinalPass, SkinPass } from './passes';
import { PipelineEventType } from '../pipeline-event';

export class PostProcessBuilder implements PipelineBuilder  {
    pipelines: Map<string, BasePass[]> = new Map();
    private _jitteredCameras = new WeakSet<Camera>();
    constructor () {
        this.init();
    }

    onGlobalPipelineStateChanged (): void {
        const passes = this.pipelines.get('forward');
        if (passes !== undefined) {
            for (let i = 0; i < passes.length; i++) {
                const pass = passes[i];
                if (typeof pass.onGlobalPipelineStateChanged === 'function') {
                    pass.onGlobalPipelineStateChanged();
                }
            }
        }
    }

    init (): void {
        const forward = new ForwardPass();
        const forwardFinal = new ForwardFinalPass();
        const shadowPass = new ShadowPass();

        // default pipeline
        this.addPass(shadowPass, 'default');

        this.addPass(forward, 'default');
        this.addPass(new ForwardTransparencySimplePass(), 'default');
        this.addPass(forwardFinal, 'default');

        // rendering dependent data generation
        this.addPass(shadowPass);

        // opaque objects forward lighting
        this.addPass(forward);
        this.addPass(new SkinPass());

        // depth-based shading
        this.addPass(new HBAOPass());

        // float output related deferred processing: hdr + fog
        this.addPass(new FloatOutputProcessPass());

        // transparency should after hdr and depth-based shading
        // temporary ignore CC_USE_FLOAT_OUTPUT
        this.addPass(new ForwardTransparencyPass());

        // user post-processing
        this.addPass(new DofPass());
        this.addPass(new TAAPass());
        this.addPass(new FxaaPass());
        this.addPass(new ColorGradingPass());
        this.addPass(new BlitScreenPass());
        this.addPass(new BloomPass());

        // final output
        this.addPass(new FSRPass()); // fsr should be final
        this.addPass(new PostFinalPass());
    }

    getPass (passClass: typeof BasePass, pipelineName = 'forward'): BasePass | undefined {
        const pp = this.pipelines.get(pipelineName);
        return pp && pp.find((p): boolean => p instanceof passClass);
    }
    addPass (pass: BasePass, pipelineName = 'forward'): void {
        let pp = this.pipelines.get(pipelineName);
        if (!pp) {
            pp = [];
            this.pipelines.set(pipelineName, pp);
        }

        const oldIdx = pp.findIndex((p): boolean => p.name === pass.name);
        if (oldIdx !== -1) {
            pp.splice(oldIdx, 1);
        }
        pp.push(pass);
    }
    insertPass (pass: BasePass, passClass: typeof BasePass, pipelineName = 'forward'): void {
        const pp = this.pipelines.get(pipelineName);
        if (pp) {
            const oldIdx = pp.findIndex((p): boolean => p.name === pass.name);
            if (oldIdx !== -1) {
                pp.splice(oldIdx, 1);
            }

            const idx = pp.findIndex((p): boolean => p instanceof passClass);
            if (idx !== -1) {
                pp.splice(idx + 1, 0, pass);
            }
        }
    }

    private initEditor (): void {
        director.root!.cameraList.forEach((cam): void => {
            if (cam.name === 'Editor Camera') {
                cam.usePostProcess = cam.projectionType === CameraProjection.PERSPECTIVE;
            }
        });
    }
    private applyPreviewCamera (camera: Camera): void {
        if (!camera.node.parent) return;
        const camComp = camera.node.parent.getComponent(CameraComponent);
        const oriCamera = camComp && camComp.camera;
        if (oriCamera) {
            camera.postProcess = oriCamera.postProcess;
            camera.usePostProcess = oriCamera.usePostProcess;
        }
    }

    private resortEditorCameras (cameras: Camera[]): Camera[] {
        const newCameras: Camera[] = [];
        for (let i = 0; i < cameras.length; i++) {
            const c = cameras[i];
            if (c.name === 'Editor Camera'
            || c.name === 'Editor UIGizmoCamera'
            || c.name === 'Scene Gizmo Camera') {
                newCameras.push(c);
            }
        }
        for (let i = 0; i < cameras.length; i++) {
            const c = cameras[i];
            if (newCameras.indexOf(c) === -1) {
                newCameras.push(c);
            }
        }
        return newCameras;
    }

    setup (cameras: Camera[], ppl: Pipeline): void {
        if (EDITOR) {
            this.initEditor();
            cameras = this.resortEditorCameras(cameras);
        }

        passContext.ppl = ppl;
        passContext.shadowPass = undefined;
        passContext.forwardPass = undefined;
        passContext.depthSlotName = '';
        passContext.isFinalCamera = false;
        passContext.isFinalPass = false;

        const activeCameras = new Set(cameras.filter((camera) => !!camera.scene));
        const taaPasses = new Set<TAAPass>();
        for (const passes of this.pipelines.values()) {
            for (const pass of passes) {
                if (pass instanceof TAAPass) taaPasses.add(pass);
            }
        }
        for (const pass of taaPasses) pass.beginFrame(activeCameras);

        let globalPP: PostProcess | undefined;
        for (let i = 0; i < PostProcess.all.length; i++) {
            const pp = PostProcess.all[i];
            if (pp.global) {
                globalPP = pp;
            }
        }

        for (let i = 0; i < cameras.length; i++) {
            const camera = cameras[i];
            if (!camera.scene) {
                continue;
            }
            ppl.update(camera);
            if (i === (cameras.length - 1)) {
                passContext.isFinalCamera = true;
            }

            if (EDITOR && camera.cameraUsage === CameraUsage.PREVIEW) {
                this.applyPreviewCamera(camera);
            }

            ppl.addBuiltinReflectionProbePass(camera);

            passContext.postProcess = camera.postProcess || globalPP;

            director.root!.pipelineEvent.emit(PipelineEventType.RENDER_CAMERA_BEGIN, camera);

            this.renderCamera(camera, ppl);
        }
    }

    getCameraPipelineName (camera: Camera): string {
        if (camera.pipeline) {
            if (!this.pipelines.has(camera.pipeline)) {
                throw new Error(`POST_PROCESS_PIPELINE_UNKNOWN: ${camera.pipeline}`);
            }
            return camera.pipeline;
        }
        return camera.usePostProcess ? 'forward' : 'default';
    }

    getCameraPasses (camera: Camera): BasePass[] {
        const pipelineName = this.getCameraPipelineName(camera);
        return this.pipelines.get(pipelineName) || [];
    }

    renderCamera (camera: Camera, ppl: Pipeline): void {
        passContext.passPathName = `${getCameraUniqueID(camera)}`;
        passContext.camera = camera;
        passContext.updateViewPort();

        const passes = this.getCameraPasses(camera);

        const taaPass = passes.find((p): boolean => p instanceof TAAPass) as TAAPass;
        const taaEnabled = !!taaPass && taaPass.checkEnable(camera);
        const transparencyIndex = taaEnabled && taaPass.setting.isolateTransparentHistory
            ? passes.findIndex((pass) => pass instanceof ForwardTransparencyPass)
            : -1;
        const transparency = passes[transparencyIndex];
        const afterTransparency = transparencyIndex >= 0 && transparency.checkEnable(camera)
            ? passes.slice(transparencyIndex + 1).filter((pass) => pass.checkEnable(camera))
            : [];
        const firstAfterTransparency = afterTransparency[0];
        const dof = firstAfterTransparency instanceof DofPass
            && Object.getPrototypeOf(firstAfterTransparency) === DofPass.prototype ? firstAfterTransparency : undefined;
        // Only the adjacent stock DOF pass is allowed to move. An extension's pass order is not ours to change.
        const canMoveDOF = !!dof && afterTransparency[1] === taaPass && dof.supportsResolvedDepth();
        const allowsIsolation = !!taaPass && (afterTransparency[0] === taaPass || canMoveDOF);
        if (taaEnabled) {
            taaPass.prepareCamera(camera, ppl, allowsIsolation);
            this._jitteredCameras.add(camera);
        }
        for (const group of this.pipelines.values()) {
            for (const pass of group) {
                if (pass instanceof TAAPass && (pass !== taaPass || !taaEnabled)) pass.disableCamera(camera);
            }
        }
        if (!taaEnabled && this._jitteredCameras.delete(camera)) {
            // Native fov assignment invalidates projection without changing the application's field of view.
            camera.fov = camera.fov;
            camera.update(true);
        }

        const floatOutputPass = passes.find((p): boolean => p instanceof FloatOutputProcessPass) as FloatOutputProcessPass;

        const rasterOffset = canMoveDOF ? taaPass.getIsolatedRasterOffset(camera) : undefined;
        const cameraPasses = rasterOffset ? passes.filter((pass) => pass !== dof) : passes;
        if (rasterOffset) cameraPasses.splice(cameraPasses.indexOf(taaPass) + 1, 0, dof!);
        let opaqueDepth = '';
        let lastPass: BasePass | undefined;
        for (let i = 0; i < cameraPasses.length; i++) {
            const pass = cameraPasses[i];
            if (!pass.checkEnable(camera)) {
                continue;
            }

            if (i === (cameraPasses.length - 1)) {
                passContext.isFinalPass = true;
            }

            if (pass.name === 'BloomPass') {
                // for override post-process builder
                (pass as BloomPass).hdrInputName = (floatOutputPass === undefined || floatOutputPass === null)
                    ? '' :  floatOutputPass.getHDRInputName();
            }

            if (pass === transparency && lastPass && taaEnabled && allowsIsolation) {
                taaPass.captureOpaqueColor(camera, ppl, lastPass.slotName(camera, 0));
            }
            pass.lastPass = lastPass;
            if (dof && pass === dof && rasterOffset) dof.render(camera, ppl, rasterOffset);
            else pass.render(camera, ppl);

            if (Object.getPrototypeOf(pass) === ForwardPass.prototype) opaqueDepth = passContext.depthSlotName;
            lastPass = pass;
        }
        // Only the active stock TAAU path supplies its exact stable-to-raster offset.
        // Other jittered effects cannot be treated as aligned depth.
        const depthOffset: readonly [number, number] | null = !taaEnabled || taaPass.setting.sampleScale === 0
            ? [0, 0] : taaPass.getAirTemporalRasterUVOffset(camera);
        registerAirOpaqueDepth(ppl, camera, depthOffset ? opaqueDepth : '', depthOffset ?? [0, 0]);
    }
}
