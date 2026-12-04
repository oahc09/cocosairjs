import * as C from 'cocosair';
import { attachAirVfxSpec } from '../air-adapter.mjs';

const load = async (file) => {
    const r = await fetch(new URL(file, import.meta.url));
    if (!r.ok) throw Error('Unable to load ' + file);
    return r.json();
};
const [halo, splash] = await Promise.all([load('halo.json'), load('splash-tail.json')]);
const spec = {
    ...halo,
    budget: { ...halo.budget, layers: 2, particles: 24, trailParticles: 24 },
    layers: [...halo.layers, ...splash.layers],
};
const app = await C.createAirApp({ canvas: '#GameCanvas', screenMode: 'container' });
C.director.root.pipeline.pipelineSceneData.isHDR = false;
const scene = new C.Scene('AIR VFX Spec');
const cameraNode = new C.Node('Camera');
scene.addChild(cameraNode);
cameraNode.setPosition(0, 0, 5);
const camera = cameraNode.addComponent(C.Camera);
camera.projection = C.Camera.ProjectionType.ORTHO;
camera.orthoHeight = 1.3;
camera.clearFlags = C.Camera.ClearFlag.SOLID_COLOR;
camera.clearColor = new C.Color(13, 24, 40, 255);
const marker = new C.Node('Halo width');
scene.addChild(marker);
marker.setPosition(0, 0.58, 0);
const renderer = marker.addComponent(C.MeshRenderer);
const mesh = C.utils.createMesh(C.primitives.box({ width: 0.9, height: 0.18, length: 0.08 }));
renderer.mesh = mesh;
const material = new C.Material();
material.initialize({ effectName: 'builtin-unlit' });
material.setProperty('mainColor', new C.Color(87, 241, 207, 255));
renderer.setMaterial(material, 0);
await app.run(scene);
const probe = new URLSearchParams(location.search).has('probe');
const selectedBackend = new URLSearchParams(location.search).get('backend');
if (probe && selectedBackend === 'gpu') {
    const layer = splash.layers[0];
    layer.backend = 'gpu';
    delete layer.trail;
}
const clock = probe ? C.createStepClock({ frameRate: 60 }) : null;
clock?.begin();
const channels = new Map([['haloScale', C.bindAirMotionNode(marker, 'scale.x')]]);
const host = { scene, session: app.session, channels };
const handle = attachAirVfxSpec(C, spec, host);
const status = document.querySelector('#status');
const actions = new Map([
    ['replay', handle.restart],
    ['pause', handle.pause],
    ['resume', handle.resume],
    [
        'release',
        async () => {
            handle.dispose();
            await app.releaseScene();
            await app.close();
            mesh.destroy();
            material.destroy();
        },
    ],
]);
let lastAction = null;
for (const [id, run] of actions)
    document.querySelector('#' + id).addEventListener('click', async (event) => {
        lastAction = [id, event.isTrusted];
        if (id === 'release') {
            for (const id of actions.keys()) document.querySelector('#' + id).disabled = true;
            clock?.end();
        }
        await run();
        status.textContent = id;
    });
if (probe) {
    const node = scene.getChildByName('AirVfx:splashTail');
    const p = node.getComponent(C.ParticleSystem);
    window.vfxProbe = {
        step: async (n) => {
            for (let i = 0; i < n; i++) await clock.step(1 / 60);
        },
        seek: (seconds) => handle.seekMotion(seconds),
        sample: () => ({
            scale: marker.scale?.x,
            count: C.isValid(node, true) ? p.getParticleCount() : 0,
            offset: node.position?.x,
            trailIndices: p.trailModule?.getModel()?.subModels[0]?.inputAssembler.indexCount ?? 0,
            gpu: p.renderer?.useGPU,
            trail: p.trailModule?.enable,
            lastAction,
            alive: C.isValid(node, true),
        }),
        checkSeed: (seed) => {
            const particleOnly = { ...splash, seed };
            const next = attachAirVfxSpec(C, particleOnly, host);
            const last = scene.children.filter((n) => n.name === node.name).at(-1).position.x;
            next.dispose();
            return last;
        },
        releaseSession: async () => {
            clock.end();
            const receipt = await app.releaseScene();
            return { receipt, valid: C.isValid(node, true) };
        },
    };
} else handle.restart();
status.textContent = 'Ready';
