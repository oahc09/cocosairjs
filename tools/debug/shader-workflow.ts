/** Optional development-only WebGL2 shader reload for one shared mesh material slot. */
import {
    createAirScreenEffect,
    director,
    EffectAsset,
    isValid,
    Material,
    type AirScreenEffectOptions,
    type MeshRenderer,
} from 'cocosair';
import { prepareEffectForRegistration, type AirEffectLayoutJson } from './effect-layout';

export type ShaderSource = AirScreenEffectOptions | AirEffectLayoutJson;
export interface ShaderWorkflowOptions {
    renderer: MeshRenderer;
    slot?: number;
    /** Reapply live uniforms and textures on each private candidate before binding. */
    configure?: (material: Material) => void;
    /** Defaults to JSON. A custom decoder can wrap a raw fragment body in AirScreenEffectOptions. */
    decode?: (text: string) => ShaderSource;
}

let revision = 0;
function register(source: ShaderSource): EffectAsset {
    const name = `air-debug-${++revision}-${source.name}`;
    if (EffectAsset.get(name)) throw Error('Debug effect name already in use: ' + name);
    if ('body' in source) return createAirScreenEffect({ ...source, name });
    const { effect } = prepareEffectForRegistration(source);
    const programs = new Map<string, string>();
    for (const shader of effect.shaders) {
        if (programs.has(shader.name)) throw Error('Duplicate program: ' + shader.name);
        const program = name + '/' + shader.name;
        programs.set(shader.name, program);
        shader.name = program;
        // The edited source invalidates a hash supplied by an offline compiler.
        delete (shader as { hash?: number }).hash;
    }
    for (const technique of effect.techniques) {
        for (const pass of technique.passes) {
            const program = programs.get(pass.program);
            if (!program) throw Error('Unknown shader: ' + pass.program);
            pass.program = program;
        }
    }
    const candidate = new EffectAsset();
    candidate.name = name;
    candidate.techniques = effect.techniques as EffectAsset.ITechniqueInfo[];
    candidate.shaders = effect.shaders as EffectAsset.IShaderInfo[];
    try {
        candidate.onLoaded();
        return candidate;
    } catch (error) {
        candidate.destroy();
        throw error;
    }
}

function link(material: Material, renderer: MeshRenderer, slot: number) {
    const model = renderer.model?.subModels[slot];
    const gl = (director.root?.device as { gl?: WebGL2RenderingContext } | undefined)?.gl;
    if (!model || !material.passes.length || !gl || gl.isContextLost())
        throw Error('A live WebGL2 submodel is required');
    return material.passes.map((pass) => {
        // WebGL2 defers compilation until gpuShader is read. Use the actual submodel
        // macro patches and backend preamble instead of compiling guessed GLSL.
        const shader = pass.getShaderVariant(model.patches) as { gpuShader?: { glProgram?: WebGLProgram } } | null;
        const program = shader?.gpuShader?.glProgram;
        if (!program || !gl.getProgramParameter(program, gl.LINK_STATUS))
            throw Error('Shader link failed: ' + pass.program);
        const uniforms: { name: string; type: number; size: number }[] = [];
        const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < count; i++) {
            const uniform = gl.getActiveUniform(program, i);
            if (uniform) uniforms.push({ name: uniform.name, type: uniform.type, size: uniform.size });
        }
        return { program: pass.program, uniforms };
    });
}

export function createAirShaderWorkflow({ renderer, slot = 0, configure, decode = JSON.parse }: ShaderWorkflowOptions) {
    if (!Number.isSafeInteger(slot) || slot < 0 || !renderer.mesh?.renderingSubMeshes[slot])
        throw RangeError('Select an existing mesh slot');
    const original = renderer.getSharedMaterial(slot);
    let current: { material: Material; effect: EffectAsset } | null = null;
    let closed = false;
    let request: AbortController | undefined;
    let stopWatching: (() => void) | undefined;
    function assertSlot() {
        const expected = current?.material ?? original;
        if (closed || !isValid(renderer, true)) throw Error('Shader workflow closed or renderer destroyed');
        if (renderer.getSharedMaterial(slot) !== expected || (renderer.getRenderMaterial(slot) ?? null) !== expected)
            throw Error('Material slot changed or contains a material instance');
    }
    assertSlot();
    function release(value: typeof current) {
        value?.material.destroy();
        value?.effect.destroy();
    }
    function apply(source: ShaderSource) {
        assertSlot();
        const candidate = { effect: register(source), material: new Material() };
        const previous = current;
        let passes: ReturnType<typeof link>;
        try {
            candidate.material.initialize({ effectAsset: candidate.effect });
            configure?.(candidate.material);
            passes = link(candidate.material, renderer, slot);
            assertSlot();
            renderer.setSharedMaterial(candidate.material, slot);
        } catch (error) {
            try {
                if (isValid(renderer, true) && renderer.getSharedMaterial(slot) === candidate.material)
                    renderer.setSharedMaterial(previous?.material ?? original, slot);
            } finally {
                release(candidate);
            }
            throw error;
        }
        current = candidate;
        release(previous);
        return { material: candidate.material, passes };
    }
    async function fetchSource<T>(url: string, consume: (text: string) => T) {
        assertSlot();
        request?.abort();
        const controller = new AbortController();
        request = controller;
        try {
            const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
            if (!response.ok) throw Error(`Shader request ${url}: HTTP ${response.status}`);
            const text = await response.text();
            if (controller.signal.aborted) throw new DOMException('Superseded shader request', 'AbortError');
            return consume(text);
        } finally {
            if (request === controller) request = undefined;
        }
    }
    function stop() {
        stopWatching?.();
        request?.abort();
    }
    return {
        reload(source: ShaderSource) {
            stop();
            return apply(source);
        },
        load(url: string) {
            stop();
            return fetchSource(url, (text) => apply(decode(text)));
        },
        watch(url: string, onError: (error: unknown) => void, intervalMs = 750) {
            assertSlot();
            if (!Number.isFinite(intervalMs) || intervalMs < 100)
                throw RangeError('Polling interval must be at least 100 ms');
            stop();
            let last: string | undefined;
            let timeout: ReturnType<typeof setTimeout>;
            const cancel = () => {
                if (stopWatching !== cancel) return;
                stopWatching = undefined;
                clearTimeout(timeout);
                request?.abort();
            };
            stopWatching = cancel;
            const poll = async () => {
                try {
                    await fetchSource(url, (text) => {
                        if (text === last) return;
                        last = text;
                        apply(decode(text));
                    });
                } catch (error) {
                    if (!isValid(renderer, true)) return cancel();
                    if (stopWatching === cancel) onError(error);
                }
                if (stopWatching === cancel) timeout = setTimeout(poll, intervalMs);
            };
            void poll();
            return cancel;
        },
        close() {
            if (closed) return;
            closed = true;
            stop();
            try {
                if (current && isValid(renderer, true) && renderer.getSharedMaterial(slot) === current.material)
                    renderer.setSharedMaterial(original && isValid(original, true) ? original : null, slot);
            } finally {
                release(current);
                current = null;
            }
        },
    };
}
