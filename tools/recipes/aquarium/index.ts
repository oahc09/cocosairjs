// Optional application recipe. The caller supplies its existing Cocos AIR instance.
import type { AirScreenPass, Camera, Texture2D } from 'cocosair';
import { aquariumFragment } from './water';

type RGB = readonly [number, number, number];
type SDK = typeof import('cocosair');

export interface AquariumWater {
    /** Top of the submerged half-space, along world Y. */
    surfaceY: number;
    /** Maximum submerged path, in world units. */
    maxPath: number;
    /** Beer-Lambert extinction per world unit, in linear RGB. */
    absorption: RGB;
    /** Linear RGB asymptote at infinite depth. */
    scatter: RGB;
    /** Displacement in source render target texels. */
    refractionPixels: number;
    caustics: number;
}
export interface ColorLut {
    size: number;
    /** Horizontal slices, x = blue * size + red, y = green. Display sRGB, RGBA8. */
    data: Uint8Array;
}

export interface AquariumDepth {
    /** Focus distance along each ray from the near plane, in world units. */
    dof?: { focusDistance: number; focusRange: number; radiusPixels: number };
    ssao?: { radiusPixels: number; distance: number; strength: number };
    ssr?: { maxDistance: number; thickness: number; strength: number; steps?: number };
}

export interface AquariumOptions extends Partial<AquariumWater> {
    camera: Camera;
    layer?: number;
    priority?: number;
    lut?: ColorLut;
    lutStrength?: number;
    depth?: AquariumDepth;
}

function numberIn(value: number, min: number, max: number, label: string): number {
    if (!Number.isFinite(value) || value < min || value > max)
        throw new RangeError(`Aquarium ${label} must be in [${min}, ${max}]`);
    return value;
}
function rgb(color: RGB, max: number): RGB {
    if (color?.length !== 3) throw new TypeError('Aquarium requires three numeric color channels');
    return [numberIn(color[0], 0, max, 'R'), numberIn(color[1], 0, max, 'G'), numberIn(color[2], 0, max, 'B')];
}

/** Derive absorption for a known linear transmittance measured through a water sample. */
export function absorptionFromTransmittance(transmittance: RGB, thickness: number): RGB {
    const [r, g, b] = rgb(transmittance, 1);
    if (Math.min(r, g, b) <= 0 || !Number.isFinite(thickness) || thickness <= 0)
        throw new RangeError('Positive thickness and transmittance required');
    return [-Math.log(r) / thickness, -Math.log(g) / thickness, -Math.log(b) / thickness];
}

function checkSize(size: number) {
    if (!Number.isInteger(size) || size < 2 || size > 64) throw new RangeError('Expected integer LUT edge in [2,64]');
}

/** Build a 3D grade without a native 3D texture. The transform receives and returns display sRGB. */
export function createColorLut(size: number, transform: (r: number, g: number, b: number) => RGB): ColorLut {
    checkSize(size);
    const data = new Uint8Array(size ** 3 * 4);
    const end = size - 1;
    let offset = 0;
    for (let g = 0; g < size; g++)
        for (let b = 0; b < size; b++)
            for (let r = 0; r < size; r++) {
                const color = rgb(transform(r / end, g / end, b / end), 1);
                for (const channel of color) data[offset++] = Math.round(channel * 255);
                data[offset++] = 255;
            }
    return { size, data };
}

function upload(cc: SDK, lut: ColorLut): Texture2D {
    const { size, data } = lut;
    checkSize(size);
    if (!(data instanceof Uint8Array) || data.byteLength !== size ** 3 * 4)
        throw new RangeError('Invalid RGBA8 LUT payload');
    if (size * size > cc.director.root!.device.capabilities.maxTextureSize)
        throw new RangeError('LUT exceeds device width');
    const texture = new cc.Texture2D();
    try {
        texture.setFilters(cc.Texture2D.Filter.LINEAR, cc.Texture2D.Filter.LINEAR);
        texture.setWrapMode(cc.Texture2D.WrapMode.CLAMP_TO_EDGE, cc.Texture2D.WrapMode.CLAMP_TO_EDGE);
        texture.reset({ width: size * size, height: size, format: cc.Texture2D.PixelFormat.RGBA8888, mipmapLevel: 1 });
        texture.uploadData(data);
        return texture;
    } catch (error) {
        texture.destroy();
        throw error;
    }
}
const defaults: AquariumWater = {
    surfaceY: 0,
    maxPath: 25,
    absorption: [0.14, 0.06, 0.04],
    scatter: [0.018, 0.14, 0.19],
    refractionPixels: 4,
    caustics: 0.4,
};
function waterSettings(base: AquariumWater, patch: Partial<AquariumWater>): AquariumWater {
    const next = { ...base, ...patch };
    return {
        surfaceY: numberIn(next.surfaceY, -1e10, 1e10, 'surfaceY'),
        maxPath: numberIn(next.maxPath, 0, 1e10, 'maxPath'),
        absorption: rgb(next.absorption, 1e10),
        scatter: rgb(next.scatter, 1),
        refractionPixels: numberIn(next.refractionPixels, 0, 256, 'refractionPixels'),
        caustics: numberIn(next.caustics, 0, 20, 'caustics'),
    };
}

export function validateAquariumDepth(settings: AquariumDepth) {
    const { dof, ssao, ssr } = settings;
    if (dof) {
        numberIn(dof.focusDistance, 0, 1e10, 'focusDistance');
        numberIn(dof.focusRange, 1e-6, 1e10, 'focusRange');
        numberIn(dof.radiusPixels, 0, 64, 'DOF radius');
    }
    if (ssao) {
        numberIn(ssao.radiusPixels, 1, 128, 'SSAO radius');
        numberIn(ssao.distance, 1e-6, 1e10, 'SSAO distance');
        numberIn(ssao.strength, 0, 8, 'SSAO strength');
    }
    if (ssr) {
        numberIn(ssr.maxDistance, 1e-6, 1e10, 'SSR distance');
        numberIn(ssr.thickness, 1e-6, ssr.maxDistance, 'SSR thickness');
        numberIn(ssr.strength, 0, 1, 'SSR strength');
        if (!Number.isInteger(numberIn(ssr.steps ?? 32, 2, 96, 'SSR steps')))
            throw Error('SSR steps must be an integer');
    }
}

/** A single camera capture with color, depth, underwater optics and an optional display grade. */
export function createAquariumPass(cc: SDK, options: AquariumOptions) {
    const { camera, layer, priority } = options;
    const events = cc.director.root?.pipelineEvent;
    if (!events || !camera?.isValid || camera.targetTexture) throw new Error('Use a live, unbound WebGL2 camera');
    const strength = numberIn(options.lutStrength ?? 1, 0, 1, 'lutStrength');
    let water = waterSettings(defaults, options);
    let time = 0,
        disposed = false,
        grade = strength;
    let texture: Texture2D | undefined;
    let pass: AirScreenPass | undefined;
    let unbind: (() => void) | undefined;
    const matrix = new Float32Array(16);
    const columns = ['inverse0', 'inverse1', 'inverse2', 'inverse3'];
    const projection = ['project0', 'project1', 'project2', 'project3'];
    // Material retains each property for future rebinds. Preserve a separate vector per uniform.
    const vectors = [...columns, ...projection].map(() => new cc.Vec4());
    const absorb = new cc.Vec4();
    const scatter = new cc.Vec4();
    const control = new cc.Vec4();
    const lens = new cc.Vec4();
    const occlusion = new cc.Vec4();
    const reflection = new cc.Vec4();
    const owner = camera.node;
    const ensureLive = () => {
        if (disposed) throw Error('Aquarium pass has been disposed');
    };
    function setDepth(settings: AquariumDepth) {
        ensureLive();
        validateAquariumDepth(settings);
        const { dof, ssao, ssr } = settings;
        lens.set(dof?.focusDistance ?? 0, dof?.focusRange ?? 1, dof?.radiusPixels ?? 0, 0);
        occlusion.set(ssao?.radiusPixels ?? 1, ssao?.distance ?? 1, ssao?.strength ?? 0, 0);
        reflection.set(ssr?.maxDistance ?? 1, ssr?.thickness ?? 0.1, ssr?.strength ?? 0, ssr?.steps ?? 32);
    }
    setDepth(options.depth ?? {});
    function setMatrix(names: string[], offset: number) {
        for (let i = 0; i < 4; i++) {
            const j = i * 4;
            const value = vectors[i + offset];
            value.set(matrix[j], matrix[j + 1], matrix[j + 2], matrix[j + 3]);
            pass!.material.setProperty(names[i], value);
        }
    }
    const sync = (native: unknown) => {
        if (disposed || !pass?.enabled || native !== camera.camera) return;
        cc.Mat4.toArray(matrix, camera.camera.matViewProjInv);
        setMatrix(columns, 0);
        if (reflection.z > 0) {
            cc.Mat4.toArray(matrix, camera.camera.matViewProj);
            setMatrix(projection, 4);
        }
        const material = pass.material;
        material.setProperty('lens', lens);
        material.setProperty('occlusion', occlusion);
        material.setProperty('reflection', reflection);
        absorb.set(...water.absorption, water.surfaceY);
        material.setProperty('absorb', absorb);
        scatter.set(...water.scatter, water.maxPath);
        material.setProperty('scatter', scatter);
        control.set(time, water.refractionPixels, water.caustics, grade);
        material.setProperty('control', control);
        for (const p of material.passes) p.update();
    };
    function setLut(lut: ColorLut | null, amount = 1) {
        ensureLive();
        numberIn(amount, 0, 1, 'lutStrength');
        const next = upload(cc, lut ?? createColorLut(2, (r, g, b) => [r, g, b]));
        try {
            pass!.material.setProperty('displayLut', next);
        } catch (error) {
            next.destroy();
            throw error;
        }
        const previous = texture;
        texture = next;
        grade = lut ? amount : 0;
        previous?.destroy();
    }
    function dispose() {
        if (disposed) return;
        disposed = true;
        events!.off(cc.PipelineEventType.RENDER_CAMERA_END, sync);
        owner.off(cc.Node.EventType.NODE_DESTROYED, dispose);
        unbind?.();
        pass?.dispose();
        texture?.destroy();
    }
    const effect =
        cc.EffectAsset.get('air-recipe-aquarium-v2') ??
        cc.createAirScreenEffect({
            name: 'air-recipe-aquarium-v2',
            constants: [...columns, ...projection, 'absorb', 'scatter', 'control', 'lens', 'occlusion', 'reflection'],
            samplers: ['sceneColor', 'sceneDepth', 'displayLut'],
            body: aquariumFragment,
        });
    try {
        pass = cc.createAirScreenPass({
            camera,
            effect,
            layer,
            priority,
            name: 'Aquarium',
            sampler: 'sceneColor',
            filter: 'linear',
            colorFormat: 'rgba8',
            depthFormat: 'depth24-stencil8',
        });
        unbind = pass.target.bindDepth(pass.material, 'sceneDepth');
        setLut(options.lut ?? null, strength);
        events.on(cc.PipelineEventType.RENDER_CAMERA_END, sync);
        owner.on(cc.Node.EventType.NODE_DESTROYED, dispose);
    } catch (error) {
        dispose();
        if (!pass && !effect.refCount && effect.isValid) effect.destroy();
        throw error;
    }
    return {
        get info() {
            return pass!.info;
        },
        setTime(seconds: number) {
            ensureLive();
            time = numberIn(seconds, -1e10, 1e10, 'time');
        },
        setWater(patch: Partial<AquariumWater>) {
            ensureLive();
            water = waterSettings(water, patch);
        },
        setEnabled(enabled: boolean) {
            ensureLive();
            pass!.setEnabled(enabled);
        },
        setLut,
        setDepth,
        dispose,
    };
}
