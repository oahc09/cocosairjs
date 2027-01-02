// Standalone application recipe. Both paths use the SDK selected by the caller.
import type { AirGpuParticleField, AirGpuParticleOptions, AirGpuParticleStep, AirInstanceBatch, Node } from 'cocosair';

type SDK = typeof import('cocosair');
export interface OrbitalOptions {
    backend: 'webgl2';
    parent: Node;
    count: number;
    seed?: number;
    /** Half-width of a sprite in local coordinates on the [-1,1] plane. */
    size?: number;
}
export interface OrbitalField {
    readonly node: Node;
    readonly info: AirInstanceBatch['info'];
    step(input: Pick<AirGpuParticleStep, 'dt' | 'pointer'>): void;
    dispose(): void;
}
type ComputeOptions = AirGpuParticleOptions & { backend: 'webgpu' };

const vertex = `precision highp float;
precision highp int;
layout(set=0,binding=1) uniform CCCamera {mat4 cc_matView;mat4 cc_matViewInv;mat4 cc_matProj;mat4 cc_matProjInv;mat4 cc_matViewProj;};
layout(set=2,binding=0) uniform CCLocal {mat4 cc_matWorld;};
layout(set=1,binding=0) uniform Constants {vec4 orbit;vec4 pointer;};
in vec3 a_position;
in vec4 i_airMat0;
in vec4 i_airMat1;
in vec4 i_airMat2;
in vec4 i_airColor;
out vec2 local;
out vec3 light;
float random(inout uint s) {
    s = s * 1664525u + 1013904223u;
    return float(s >> 8u) / 16777216.0;
}
void main() {
    uint seed = uint(orbit.y) | (uint(orbit.z) << 16u);
    uint s = seed ^ (uint(gl_InstanceID) * 2654435761u);
    float radial = random(s);
    float phase = random(s) * 6.2831853;
    float lane = random(s);
    float radius = 0.14 + 0.65 * sqrt(radial) + 0.035 * sin(phase + orbit.x);
    float angle = phase + orbit.x * (1.6 - radial) + lane * 0.4;
    vec2 center = radius * vec2(cos(angle), sin(angle));
    vec2 d = center - pointer.xy;
    float falloff = 1.0 - smoothstep(0.0, pointer.w, length(d));
    center += (vec2(-d.y, d.x) - 0.62 * d) * pointer.z * falloff;
    local = a_position.xy;
    vec2 pos = clamp(center,vec2(-0.94),vec2(0.94)) + local * orbit.w * (0.5 + lane);
    mat3 basis = mat3(i_airMat0.xyz, i_airMat1.xyz, i_airMat2.xyz);
    gl_Position = cc_matViewProj * cc_matWorld * vec4(basis * vec3(pos,0.0),1.0);
    light = i_airColor.rgb * mix(vec3(0.05,0.55,1.0),vec3(1.0,0.4,0.04),smoothstep(0.75,1.0,lane));
}`;
const fragment = `precision highp float;
in vec2 local;
in vec3 light;
layout(location=0) out vec4 cc_FragColor;
void main() {
    float r2 = dot(local, local);
    if (r2 >= 1.0) discard;
    float glow = exp(-4.0 * r2) * (1.0 - r2);
    cc_FragColor = vec4(light * (0.5 + glow),glow);
}`;

function register(cc: SDK) {
    const { Format, Type, ShaderStageFlagBit, BlendFactor } = cc.gfx;
    const strip = (source: string) => source.replace(/layout\s*\([^)]*\)\s*/g, '');
    const name = 'recipe-analytic-orbit-v1';
    const builtin = (block: string, set: number, binding: number) => ({
        blocks: [{ name: block, set, binding, defines: [] }],
        samplerTextures: [],
        buffers: [],
        images: [],
    });
    const effect = Object.assign(new cc.EffectAsset(), {
        name,
        techniques: [
            {
                passes: [
                    {
                        program: name,
                        rasterizerState: { cullMode: 0 },
                        depthStencilState: { depthTest: true, depthWrite: false },
                        blendState: {
                            targets: [
                                {
                                    blend: true,
                                    blendSrc: BlendFactor.SRC_ALPHA,
                                    blendDst: BlendFactor.ONE,
                                    blendSrcAlpha: BlendFactor.ZERO,
                                    blendDstAlpha: BlendFactor.ONE,
                                },
                            ],
                        },
                    },
                ],
            },
        ],
        shaders: [
            {
                name,
                glsl4: { vert: vertex, frag: fragment },
                glsl3: { vert: strip(vertex), frag: strip(fragment) },
                defines: [],
                builtins: {
                    statistics: {
                        CC_EFFECT_USED_VERTEX_UNIFORM_VECTORS: 26,
                        CC_EFFECT_USED_FRAGMENT_UNIFORM_VECTORS: 0,
                    },
                    globals: builtin('CCCamera', 0, 1),
                    locals: builtin('CCLocal', 2, 0),
                },
                attributes: [
                    { name: 'a_position', format: Format.RGB32F, location: 0, defines: [] },
                    ...cc.AIR_INSTANCE_ATTRIBUTES.map((name, i) => ({
                        name,
                        format: Format.RGBA32F,
                        location: 8 + i,
                        isInstanced: true,
                        defines: [],
                    })),
                ],
                blocks: [
                    {
                        name: 'Constants',
                        set: 1,
                        binding: 0,
                        stageFlags: ShaderStageFlagBit.VERTEX,
                        members: ['orbit', 'pointer'].map((name) => ({ name, type: Type.FLOAT4, count: 1 })),
                    },
                ],
            },
        ],
    });
    effect.onLoaded();
    return effect;
}

function bounded(value: number, min: number, max: number, key: string) {
    if (!Number.isFinite(value) || value < min || value > max) throw RangeError(`${key} outside [${min}, ${max}]`);
    return value;
}

function orbitField(cc: SDK, options: OrbitalOptions): OrbitalField {
    const { parent, count, seed = 101, size = 0.012 } = options;
    if (!Number.isInteger(count) || !Number.isInteger(seed)) throw RangeError('Expected integer count and seed');
    bounded(count, 1, 65536, 'count');
    bounded(seed, 0, 0xffffffff, 'seed');
    bounded(size, 0.0001, 0.04, 'size');
    const orbit = new cc.Vec4(0, seed & 65535, seed >>> 16, size);
    const pointer = new cc.Vec4(0, 0, 0, 0.2);
    const mesh = cc.utils.createMesh({
        positions: [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0],
        indices: [0, 1, 2, 0, 2, 3],
        minPos: new cc.Vec3(-1, -1, 0),
        maxPos: new cc.Vec3(1, 1, 0),
    });
    const material = new cc.Material();
    let batch: AirInstanceBatch;
    let disposed = false;
    function dispose() {
        if (disposed) return;
        disposed = true;
        batch?.node.off(cc.Node.EventType.NODE_DESTROYED, dispose);
        batch?.dispose();
        material.destroy();
        mesh.destroy();
    }
    try {
        const effect = cc.EffectAsset.get('recipe-analytic-orbit-v1') ?? register(cc);
        material.initialize({ effectAsset: effect });
        material.setProperty('orbit', orbit);
        material.setProperty('pointer', pointer);
        batch = cc.createAirInstanceBatch({
            parent,
            mesh,
            material,
            capacity: count,
            count,
            name: 'Orbital particles',
        });
        batch.node.on(cc.Node.EventType.NODE_DESTROYED, dispose);
    } catch (error) {
        dispose();
        throw error;
    }
    return {
        node: batch.node,
        get info() {
            return batch.info;
        },
        step(input) {
            if (disposed) throw Error('Disposed particle field');
            const dt = bounded(input.dt, 0, 1 / 30, 'dt');
            const p = input.pointer;
            pointer.set(
                bounded(p?.x ?? 0, -1, 1, 'x'),
                bounded(p?.y ?? 0, -1, 1, 'y'),
                bounded(p?.strength ?? 0, -32, 32, 'strength') * 0.1,
                bounded(p?.radius ?? 0.2, 0.001, 2, 'radius'),
            );
            orbit.x += dt;
            material.setProperty('orbit', orbit);
            material.setProperty('pointer', pointer);
        },
        dispose,
    };
}

export function createParticleField(cc: SDK, options: OrbitalOptions): Promise<OrbitalField>;
export function createParticleField(cc: SDK, options: ComputeOptions): Promise<AirGpuParticleField>;
export async function createParticleField(cc: SDK, options: OrbitalOptions | ComputeOptions) {
    if (options.backend === 'webgpu') return cc.createAirGpuParticleField(options);
    if (options.backend !== 'webgl2' || cc.director.root?.device.gfxAPI !== cc.gfx.API.WEBGL2)
        throw Error('Select webgl2 on an initialized WebGL2 app or webgpu on an initialized WebGPU app');
    return orbitField(cc, options);
}
