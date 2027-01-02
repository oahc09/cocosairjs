import { property, serializable } from '../../../core/data/class-decorator';
import { ccclass, disallowMultiple, executeInEditMode, help, menu, range, slide, tooltip } from '../../../core/data/decorators';
import type { TextureBase } from '../../../asset/assets/texture-base';
import type { MeshRenderer } from '../../../3d/framework/mesh-renderer';
import { TAA_RIGID_LIMIT } from '../../../../air/builtin/taa-rigid-motion';
import { PostProcessSetting } from './post-process-setting';

@ccclass('cc.TAA')
@help('cc.TAA')
@menu('PostProcess/TAA')
@disallowMultiple
@executeInEditMode
export class TAA extends PostProcessSetting {
    private _historyRevision = 0;

    get historyRevision (): number { return this._historyRevision; }

    /** Discard accumulated samples after a camera cut or scene discontinuity. */
    resetHistory (): void { ++this._historyRevision; }

    /** WebGL2 Custom forward pipeline: keep blended color out of TAA history.
     * Adds two fullscreen passes. Supports adjacent stock DOF after the resolve;
     * does not override an active authored TAAMask or custom pass ordering.
     */
    @property
    isolateTransparentHistory = false;

    /** Opt-in full-viewport WebGL2/WebGPU Custom temporal reconstruction to native output size.
     * Unsupported pipeline combinations retain stock TAA; check runtime support before relying on it.
     */
    @property
    temporalUpscale = false;

    /** Spatial reconstruction of the current low-resolution source. */
    reconstructionFilter: 'bilinear' | 'lanczos2' = 'lanczos2';

    /** Optional scene-raster RGBA16F/RGBA32F motion data: RG stable current-to-prior UV,
     * B previous positive eye-space depth, A validity. UV follows the backend native
     * raster orientation. The producer owns and updates this texture.
     */
    motionVectorTexture: TextureBase | null = null;

    /** Experimental automatic native WebGPU rigid opaque motion raster.
     * Explicit authored motion takes priority; unsupported visible geometry invalidates history. */
    autoRigidMotion = false;

    private readonly _trackedRigidMeshes = new Set<MeshRenderer>();

    /** Register a rigid opaque mesh for conservative screen-space history rejection.
     * WebGL2 stock TAA or opt-in WebGL2/WebGPU temporal upscale, full viewport.
     * At most eight registered meshes per setting.
     * Returns false if the mesh is invalid or the setting has reached capacity.
     */
    trackRigidMotion (renderer: MeshRenderer): boolean {
        if (!renderer.isValid) return false;
        if (this._trackedRigidMeshes.has(renderer)) return true;
        this.pruneRigidMotion();
        if (this._trackedRigidMeshes.size === TAA_RIGID_LIMIT) return false;
        this._trackedRigidMeshes.add(renderer);
        return true;
    }

    /** Unregistration rejects the previous footprint on the next resolve. */
    untrackRigidMotion (renderer: MeshRenderer): void { this._trackedRigidMeshes.delete(renderer); }

    /** @internal */
    get trackedRigidMotion (): ReadonlySet<MeshRenderer> {
        this.pruneRigidMotion();
        return this._trackedRigidMeshes;
    }

    private pruneRigidMotion (): void {
        for (const mesh of this._trackedRigidMeshes) if (!mesh.isValid) this._trackedRigidMeshes.delete(mesh);
    }

    @serializable
    protected _sampleScale = 1;

    @tooltip('i18n:taa.sampleScale')
    @slide
    @range([0.01, 5, 0.01])
    @property
    get sampleScale (): number {
        return this._sampleScale;
    }
    set sampleScale (v: number) {
        this._sampleScale = v;
    }

    @serializable
    protected _feedback = 0.95;
    @tooltip('i18n:taa.feedback')
    @slide
    @range([0.0, 1, 0.01])
    @property
    get feedback (): number {
        return this._feedback;
    }
    set feedback (v: number) {
        this._feedback = v;
    }
}
