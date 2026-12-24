try {
    const m = await import('/build/cocosair.module.js');
    const renderer = new URLSearchParams(location.search).get('renderer') || 'webgpu';
    const app = await m.createAirApp({ canvas: '#GameCanvas', renderer });
    const owner = m.director.root.device,
        g = m.gfx;
    const code = async (fn) => {
        try {
            await fn();
            return 'accepted';
        } catch (e) {
            return e.code || e.name;
        }
    };
    if (renderer === 'webgl2') {
        const target = m.createAirRenderTarget({ width: 8, height: 4 });
        const before = target.info;
        target.resize(4, 2);
        const after = target.info;
        target.dispose();
        target.dispose();
        window.probe = {
            result: {
                before,
                after,
                disposed: target.info.disposed,
                unsupported: await code(() => m.createAirWebGPURenderTarget(app, { width: 4, height: 4 })),
            },
            close: () => app.close(),
        };
    } else {
        const device = owner.nativeDevice,
            canvas = app.canvas,
            context = canvas.getContext('webgpu');
        const target = await m.createAirWebGPURenderTarget(app, { width: 8, height: 4, colorFormat: 'rgba16float' });
        const legacyResult = await code(() => m.createAirRenderTarget({ width: 4, height: 4 }));
        const mrt = m.createAirMRTTarget({
            width: 8,
            height: 4,
            depthFormat: g.Format.DEPTH,
            colorAttachments: [{ format: g.Format.RGBA16F, clearValue: [0.25, 0.5, 0.75, 1] }],
        });
        const mrtDepth = mrt.depthTexture.gpuTexture.gpuTexture;
        const mrtColor = mrt.textures[0].gpuTexture.gpuTexture;
        const cmd = owner.createCommandBuffer(new g.CommandBufferInfo(owner.queue));
        cmd.begin();
        mrt.beginPass(cmd);
        mrt.endPass(cmd);
        cmd.end();
        owner.queue.submit([cmd]);
        await device.queue.onSubmittedWorkDone();
        const nativeOwner = target.device === device;
        const module = device.createShaderModule({
            code: `
            @vertex fn vs(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
                let p=array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3));return vec4f(p[i],.25,1);
            }
            @vertex fn far(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {
                let p=array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3));return vec4f(p[i],.75,1);
            }
            @fragment fn red()->@location(0) vec4f{return vec4f(.8,0,.2,1);}
            @fragment fn blue()->@location(0) vec4f{return vec4f(0,0,1,1);}
            @group(0) @binding(0) var color:texture_2d<f32>;
            @group(0) @binding(1) var depth:texture_depth_2d;
            @fragment fn showDepthColor()->@location(0) vec4f {
                let c=textureLoad(color,vec2i(1,1),0);
                let d=textureLoad(depth,vec2i(1,1),0);
                return vec4f(c.r,d,c.b,1);
            }
        `,
        });
        const native = canvas.getContext('webgpu').getCurrentTexture();
        const draw = (vertex, fragment) =>
            device.createRenderPipelineAsync({
                layout: 'auto',
                vertex: { module, entryPoint: vertex },
                fragment: { module, entryPoint: fragment, targets: [{ format: 'rgba16float' }] },
                depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
            });
        const [near, far, preview] = await Promise.all([
            draw('vs', 'red'),
            draw('far', 'blue'),
            device.createRenderPipelineAsync({
                layout: 'auto',
                vertex: { module, entryPoint: 'vs' },
                fragment: { module, entryPoint: 'showDepthColor', targets: [{ format: native.format }] },
            }),
        ]);
        const sample = async (color, depth, drawScene) => {
            const encoder = device.createCommandEncoder();
            if (drawScene) {
                const pass = encoder.beginRenderPass({
                    colorAttachments: [{ view: color, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }],
                    depthStencilAttachment: {
                        view: depth,
                        depthClearValue: 1,
                        depthLoadOp: 'clear',
                        depthStoreOp: 'store',
                    },
                });
                pass.setPipeline(near);
                pass.draw(3);
                pass.setPipeline(far);
                pass.draw(3);
                pass.end();
            }
            const bindings = device.createBindGroup({
                layout: preview.getBindGroupLayout(0),
                entries: [
                    { binding: 0, resource: color },
                    { binding: 1, resource: depth },
                ],
            });
            const pass = encoder.beginRenderPass({
                colorAttachments: [
                    {
                        view: context.getCurrentTexture().createView(),
                        loadOp: 'clear',
                        storeOp: 'store',
                        clearValue: [0, 0, 0, 1],
                    },
                ],
            });
            pass.setPipeline(preview);
            pass.setBindGroup(0, bindings);
            pass.draw(3);
            pass.end();
            device.queue.submit([encoder.finish()]);
            await device.queue.onSubmittedWorkDone();
        };
        const observed = () => {
            const a = target.attachments;
            return {
                size: [a.color.width, a.color.height],
                depthSize: [a.depth.width, a.depth.height],
                color: a.color.format,
                depth: a.depth.format,
                usage: [a.color.usage, a.depth.usage],
                generation: a.generation,
                owner: nativeOwner,
            };
        };
        const initial = target.attachments;
        const destroyed = new Map();
        const originalDestroy = GPUTexture.prototype.destroy;
        const track = new Set([initial.color, initial.depth]);
        GPUTexture.prototype.destroy = function () {
            if (track.has(this)) destroyed.set(this, (destroyed.get(this) ?? 0) + 1);
            return originalDestroy.call(this);
        };
        window.probe = {
            target,
            legacyResult,
            mrtResult: { depth: mrtDepth.format, color: mrtColor.format },
            observed,
            draw: () => sample(target.attachments.colorView, target.attachments.depthView, true),
            drawMrt: () => sample(mrtColor.createView(), mrtDepth.createView(), false),
            async reject() {
                const old = target.attachments;
                const bad = await code(() => target.resize(0, 5));
                const still = target.attachments === old;
                return { bad, still };
            },
            async resize() {
                await target.resize(4, 2);
                track.add(target.attachments.color);
                track.add(target.attachments.depth);
                return {
                    changed: target.attachments.color !== initial.color && target.attachments.depth !== initial.depth,
                    retired: [destroyed.get(initial.color), destroyed.get(initial.depth)],
                    ...observed(),
                };
            },
            async duplicate() {
                const a = target.attachments;
                await target.resize(a.width, a.height);
                return target.attachments === a;
            },
            async close() {
                mrt.dispose();
                target.dispose();
                target.dispose();
                const result = await code(() => target.resize(8, 4));
                const auto = await m.createAirWebGPURenderTarget(app, {
                    width: 2,
                    height: 2,
                    colorFormat: 'rgba8unorm',
                    depthFormat: 'none',
                });
                const color = auto.attachments.color;
                track.add(color);
                try {
                    await app.close();
                    return { result, autoDisposed: auto.disposed, destroyed: [...track].map((t) => destroyed.get(t)) };
                } finally {
                    GPUTexture.prototype.destroy = originalDestroy;
                }
            },
        };
    }
} catch (e) {
    window.failure = String(e.stack || e);
}
