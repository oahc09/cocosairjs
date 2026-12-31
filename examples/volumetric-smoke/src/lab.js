import * as cc from 'cocosair';

// Shared authored scene for the three independent profiles. The native device
// owns simulation and optical attachments; CPU only submits bounded uniforms.
export async function runVolumeLab(profile, createField) {
    const canvas = document.getElementById('GameCanvas'),
        status = document.getElementById('status'),
        controls = document.getElementById('controls'),
        steps = document.getElementById('steps'),
        lit = document.getElementById('lighting'),
        pause = document.getElementById('pause'),
        reset = document.getElementById('reset'),
        debug = document.getElementById('slice'),
        move = document.getElementById('move');
    const renderer =
        new URLSearchParams(location.search).get('renderer') === 'webgl2' || !navigator.gpu ? 'webgl2' : 'webgpu';
    const app = await cc.createAirApp({
        canvas,
        renderer,
        pixelRatioCap: 1.5,
        screenMode: 'container',
        container: '#stage',
    });
    const scene = new cc.Scene('Local volume laboratory: ' + profile),
        cn = new cc.Node('Opaque camera');
    scene.addChild(cn);
    cn.setPosition(0, 0.3, 3.8);
    cn.lookAt(new cc.Vec3(0, 0.4, 0));
    const camera = cn.addComponent(cc.Camera);
    Object.assign(camera, {
        visibility: cc.Layers.Enum.DEFAULT,
        clearFlags: cc.Camera.ClearFlag.SOLID_COLOR,
        clearColor: new cc.Color(13, 23, 37, 255),
        near: 0.1,
        far: 20,
        fov: 48,
    });
    const count = profile === 'smoke' ? 1000 : profile === 'fire' ? 10000 : 50000;
    let field,
        fallback,
        cap,
        output,
        buffer,
        clock,
        closed = false,
        paused = false,
        shift = false,
        debugging = false,
        frames = 0;
    function panel(name, positions, color) {
        const n = new cc.Node(name);
        scene.addChild(n);
        const r = n.addComponent(cc.MeshRenderer),
            mat = new cc.Material();
        mat.initialize({
            effectName: 'builtin-unlit',
            states: { rasterizerState: { cullMode: cc.gfx.CullMode.NONE } },
        });
        mat.setProperty('mainColor', color);
        r.mesh = cc.utils.createMesh({ positions, indices: [0, 1, 2, 1, 3, 2] }, undefined, { calculateBounds: true });
        r.setSharedMaterial(mat, 0);
    }
    panel(
        'Foreground opaque blocker',
        [0.1, 0, 0.55, 0.78, 0, 0.55, 0.1, 0.62, 0.55, 0.78, 0.62, 0.55],
        new cc.Color(91, 116, 136, 255),
    );
    panel('Floor', [-3, -0.04, 2, 3, -0.04, 2, -3, -0.04, -3, 3, -0.04, -3], new cc.Color(51, 64, 77, 255));
    const capability = cc.airVolumetricParticleCapability();
    let frame = () => {};
    if (capability.native) {
        const device = cc.director.root.device.nativeDevice,
            context = canvas.getContext('webgpu'),
            size = 384;
        cap = new cc.RenderTexture();
        cap.initialize({ width: size, height: size });
        camera.targetTexture = cap;
        output = device.createTexture({
            size: [size, size],
            format: 'rgba16float',
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
        });
        field = await createField(app, {
            count,
            width: size,
            height: size,
            resolutionScale: 0.5,
            sliceSize: 32,
            slices: 24,
            profile,
            seed: 2026,
        });
        const module = device.createShaderModule({
            code: '@vertex fn v(@builtin(vertex_index) i:u32)->@builtin(position) vec4f {let p=array<vec2f,3>(vec2f(-1.,-1.),vec2f(3.,-1.),vec2f(-1.,3.));return vec4f(p[i],0.,1.);} @group(0) @binding(0) var src:texture_2d<f32>; @group(0) @binding(1) var sm:sampler; @group(0) @binding(2) var<uniform> params:vec4f; @fragment fn f(@builtin(position) pos:vec4f)->@location(0) vec4f {let v=textureSampleLevel(src,sm,pos.xy/params.xy,0.); let c=max(select(v.rgb,vec3f(v.r,v.g*.25,v.r*.6),params.w>0.5),vec3f(0.));let m=c/(vec3f(1.)+c);let srgb=select(1.055*pow(m,vec3f(1./2.4))-.055,12.92*m,m<vec3f(.0031308));return vec4f(select(srgb,m,params.z>0.5),1.);}',
        });
        const format = context.getCurrentTexture().format,
            pipeline = await device.createRenderPipelineAsync({
                layout: 'auto',
                vertex: { module, entryPoint: 'v' },
                fragment: { module, entryPoint: 'f', targets: [{ format }] },
            });
        buffer = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        const sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
        const group = (texture) =>
            device.createBindGroup({
                layout: pipeline.getBindGroupLayout(0),
                entries: [
                    { binding: 0, resource: texture.createView() },
                    { binding: 1, resource: sampler },
                    { binding: 2, resource: { buffer } },
                ],
            });
        const normalGroup = group(output),
            debugGroup = group(field.atlasTexture);
        frame = () => {
            if (closed) return;
            const x = shift ? 0.6 : 0,
                draw = {
                    ...cc.getAirVolumetricOpaqueAttachments(camera),
                    output,
                    bounds: { min: [-0.95 + x, 0.0, -0.75], max: [0.95 + x, 2.2, 0.35] },
                    raySteps: Number(steps.value),
                    shadowSteps: lit.checked ? 4 : 0,
                    ambient: 0.18,
                    lightColor: lit.checked ? [1.1, 0.95, 0.8] : [0, 0, 0],
                    lightDirection: [-0.6, 0.8, 0.3],
                    density: profile === 'fog' ? 0.48 : 1.1,
                    emission: profile === 'fire' ? 3.2 : 0,
                    emissionColor: [1.6, 0.2, 0.025],
                    albedo: profile === 'fire' ? [0.65, 0.24, 0.12] : [0.68, 0.78, 0.9],
                };
            if (paused) field.draw(draw);
            else field.stepAndDraw({ dt: 1 / 60 }, draw);
            const current = context.getCurrentTexture();
            device.queue.writeBuffer(
                buffer,
                0,
                new Float32Array([current.width, current.height, format.endsWith('srgb') ? 1 : 0, debugging ? 1 : 0]),
            );
            const encoder = device.createCommandEncoder(),
                pass = encoder.beginRenderPass({
                    colorAttachments: [
                        { view: current.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] },
                    ],
                });
            pass.setPipeline(pipeline);
            pass.setBindGroup(0, debugging ? debugGroup : normalGroup);
            pass.draw(3);
            pass.end();
            device.queue.submit([encoder.finish()]);
            frames++;
            status.value =
                'WebGPU native optical field | ' +
                count +
                ' particles | ' +
                steps.value +
                ' steps | ' +
                Math.round(field.info.gpuBytes / 1024) +
                ' KiB owned | GPU simulation / CPU readback 0';
        };
    } else {
        fallback = cc.createAirVolumetricParticleFallback(app, {
            parent: scene,
            count: Math.min(count, 4096),
            profile,
            position: [0, 0, 0],
        });
        steps.disabled = lit.disabled = debug.disabled = true;
        status.value = 'WebGL2 billboard-2d fallback | no volume optical depth or self-shadow';
        frame = () => {
            frames++;
        };
    }
    const update = () => {
        try {
            frame();
        } catch (e) {
            status.value = String(e);
            console.error(e);
            cc.director.off(cc.Director.EVENT_AFTER_DRAW, update);
        }
    };
    pause.onclick = () => {
        paused = !paused;
        pause.textContent = paused ? 'Resume' : 'Pause';
        if (fallback) paused ? fallback.pause() : fallback.resume();
    };
    reset.onclick = () => {
        field?.reset(2026);
        fallback?.reset();
    };
    debug.onclick = () => {
        debugging = !debugging;
        debug.textContent = debugging ? 'Photo' : 'Slice atlas';
    };
    move.onclick = () => {
        shift = !shift;
        if (fallback) fallback.system.node.setPosition(shift ? 0.6 : 0, 0, 0);
    };
    cc.director.on(cc.Director.EVENT_AFTER_DRAW, update);
    app.run(scene);
    if (new URLSearchParams(location.search).has('step')) {
        clock = cc.createStepClock();
        clock.begin();
    }
    cc.director.once(cc.Director.EVENT_AFTER_DRAW, () => {
        window.__appReady = true;
    });
    async function close() {
        if (closed) return;
        closed = true;
        cc.director.off(cc.Director.EVENT_AFTER_DRAW, update);
        controls.querySelectorAll('button').forEach((b) => (b.onclick = null));
        clock?.end();
        field?.dispose();
        fallback?.dispose();
        camera.targetTexture = null;
        cap?.destroy();
        output?.destroy();
        buffer?.destroy();
        await app.close();
    }
    window.__volumeDemo = {
        profile,
        renderer,
        app,
        close,
        async step() {
            if (!clock) throw Error('Use ?step for a controlled frame');
            await clock.step(1 / 60);
            if (renderer === 'webgpu') await cc.director.root.device.nativeDevice.queue.onSubmittedWorkDone();
        },
        get info() {
            return { frames, paused, debugging, shift, field: field?.info, fallback: fallback?.kind };
        },
    };
    if (clock) await window.__volumeDemo.step();
    window.addEventListener('pagehide', close, { once: true });
}
