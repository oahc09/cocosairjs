// Observation only: delegate every native call unchanged, record actual return/terminal status.
export function observeNative(device, backend) {
    const rows = [],
        restore = [],
        settled = [];
    let stage = 'setup',
        sequence = 0;
    const add = (kind, detail = {}) => rows.push({ sequence: ++sequence, stage, kind, ...detail });
    const wrap = (object, name, callback) => {
        const method = object[name];
        if (!method) return;
        object[name] = function (...args) {
            return callback.call(this, method, args);
        };
        restore.push(() => (object[name] = method));
    };
    const shaderNames = new WeakMap(),
        pipelineNames = new WeakMap();
    const label = (s) => shaderNames.get(s) ?? s?.label ?? '(unknown)';
    if (backend === 'webgpu') {
        const native = device.nativeDevice;
        wrap(native, 'createShaderModule', function (original, args) {
            const result = original.apply(this, args),
                name = args[0].label || '(unlabelled)';
            shaderNames.set(result, name);
            add('native-shader-module', { name });
            settled.push(
                result.getCompilationInfo().then((info) =>
                    add('native-shader-diagnostics', {
                        name,
                        messages: info.messages.map((m) => ({ type: m.type, message: m.message })),
                    }),
                ),
            );
            return result;
        });
        for (const method of ['createRenderPipeline', 'createRenderPipelineAsync']) {
            wrap(native, method, function (original, args) {
                const name = label(args[0].vertex.module) + ' / ' + label(args[0].fragment?.module),
                    detail = {
                        name,
                        cull: args[0].primitive?.cullMode,
                        depth: args[0].depthStencil?.depthWriteEnabled,
                        samples: args[0].multisample?.count,
                        target: args[0].fragment?.targets.map((t) => t?.format),
                    };
                add(method, detail);
                const result = original.apply(this, args);
                if (method.endsWith('Async'))
                    settled.push(
                        result.then(
                            (p) => {
                                pipelineNames.set(p, name);
                                add('async-pipeline-resolved', detail);
                            },
                            (e) => add('async-pipeline-rejected', { ...detail, error: String(e) }),
                        ),
                    );
                else pipelineNames.set(result, name);
                return result;
            });
        }
        wrap(native.queue, 'submit', function (original, args) {
            const result = original.apply(this, args);
            add('native-submit');
            return result;
        });
    } else {
        const gl = device.gl,
            programNames = new WeakMap(),
            moduleRows = new WeakMap();
        let current;
        const shaderKind = (shader) => {
            const src = gl.getShaderSource(shader) || '';
            return src.includes('v_clip_depth') && src.includes('baseColor')
                ? 'gltf-shadow-fragment'
                : src.includes('v_clip_depth')
                  ? 'shadow-vertex'
                  : src.includes('airAlbedoUV0')
                    ? 'gltf-color'
                    : src.includes('AIR_U02_BAD_SHADOW')
                      ? 'intentional-failure'
                      : 'other';
        };
        wrap(gl, 'compileShader', function (original, args) {
            const result = original.apply(this, args),
                shader = args[0],
                name = shaderKind(shader);
            const ok = gl.getShaderParameter(shader, gl.COMPILE_STATUS);
            shaderNames.set(shader, name);
            moduleRows.set(shader, { name, ok });
            add('native-compile', { name, ok, log: ok ? '' : gl.getShaderInfoLog(shader) });
            return result;
        });
        wrap(gl, 'linkProgram', function (original, args) {
            const attached = gl.getAttachedShaders(args[0]).map(label),
                result = original.apply(this, args);
            const name = attached.join(' / '),
                ok = gl.getProgramParameter(args[0], gl.LINK_STATUS);
            programNames.set(args[0], name);
            add('native-link', { name, ok, log: ok ? '' : gl.getProgramInfoLog(args[0]) });
            return result;
        });
        wrap(gl, 'useProgram', function (original, args) {
            const result = original.apply(this, args);
            current = args[0];
            return result;
        });
        for (const method of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
            wrap(gl, method, function (original, args) {
                const result = original.apply(this, args);
                add('native-draw', { name: programNames.get(current) || '(uncatalogued)' });
                return result;
            });
        }
    }
    wrap(device, 'createShader', function (original, args) {
        const result = original.apply(this, args);
        add('engine-shader', { name: args[0]?.name });
        return result;
    });
    wrap(device, 'createPipelineState', function (original, args) {
        const result = original.apply(this, args);
        add('engine-pso', { name: args[0]?.shader?.name, layout: args[0]?.inputState?.attributes?.length });
        return result;
    });
    return {
        rows,
        mark(name) {
            stage = name;
            add('boundary');
        },
        async finish() {
            await Promise.all(settled);
            for (const undo of restore.reverse()) undo();
        },
    };
}
