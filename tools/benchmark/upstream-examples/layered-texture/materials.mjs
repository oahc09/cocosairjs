import * as cc from '/build/cocosair.module.js';
const $ = (id) => document.getElementById(id),
    g = cc.gfx,
    backend = new URL(location.href).searchParams.get('renderer') || 'webgl2';
$('back').search = location.search;
const app = await cc.createAirApp({
    canvas: document.querySelector('canvas'),
    screenMode: 'container',
    container: '#host',
    pixelRatioCap: 1,
    renderer: backend,
});
const d = cc.director.root.device;
if (d.gfxAPI !== (backend === 'webgl2' ? g.API.WEBGL2 : g.API.WEBGPU)) throw Error('backend unavailable');
cc.director.root.pipeline.pipelineSceneData.isHDR = false;
let clock,
    src,
    B,
    phase,
    receiptA,
    receiptB,
    busy = false;
const frames = async () => {
    await clock.step(1 / 60);
    await clock.step(1 / 60);
    await clock.step(1 / 60);
};
function newScene(name) {
    const scene = new cc.Scene('Material ' + name),
        cnode = new cc.Node('Orthographic camera');
    scene.addChild(cnode);
    cnode.setPosition(0, 0, 3);
    const c = cnode.addComponent(cc.Camera);
    c.projection = cc.Camera.ProjectionType.ORTHO;
    c.near = 0.1;
    c.far = 10;
    c.orthoHeight = 1;
    c.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
    c.clearColor = new cc.Color(12, 23, 32, 255);
    const n = new cc.Node('Material plate ' + name);
    scene.addChild(n);
    const mr = n.addComponent(cc.MeshRenderer),
        mesh = cc.utils.createMesh({
            positions: [-1.55, -0.8, 0, 1.55, -0.8, 0, -1.55, 0.8, 0, 1.55, 0.8, 0],
            uvs: [0, 0, 1, 0, 0, 1, 1, 1],
            indices: [0, 1, 2, 2, 1, 3],
        });
    mr.mesh = mesh;
    const mat = new cc.Material();
    mat.initialize({ effectName: 'builtin-unlit', defines: { USE_TEXTURE: true } });
    mr.setMaterial(mat, 0);
    app.run(scene);
    app.session.own(() => mat.destroy(), 'EX02 material ' + name);
    app.session.own(() => mesh.destroy(), 'EX02 mesh ' + name);
    return mat;
}
function bind(mat, lease) {
    const pass = mat.passes[0],
        binding = pass.getBinding('mainTexture');
    if (binding < 0) throw Error('texture binding missing');
    pass.bindTexture(binding, lease.texture);
    pass.bindSampler(binding, lease.sampler);
    pass.update();
}
function sampler(v) {
    return new g.SamplerInfo(v, v, g.Filter.NONE, g.Address.CLAMP, g.Address.CLAMP);
}
function status() {
    return { backend, phase, state: src.state, receiptA, receiptB, activeScene: app.getScene()?.name || null };
}
async function display(phaseName) {
    phase = phaseName;
    $('status').textContent =
        phase === 'A'
            ? 'A active • point sampled • source + 2 leases'
            : phase === 'B'
              ? 'B active • linear sampled • A and the source owner retired'
              : 'Both scenes retired • 0 surviving leases';
    $('handoff').disabled = phase !== 'A';
    $('retire').disabled = phase !== 'B';
    window.materialReceipt = status();
}
const mat = newScene('A');
src = cc.createAirSharedTexture(
    d,
    new g.TextureInfo(
        g.TextureType.TEX2D,
        g.TextureUsageBit.SAMPLED | g.TextureUsageBit.TRANSFER_DST,
        g.Format.RGBA8,
        2,
        2,
    ),
    app.session,
);
const r = new g.BufferTextureCopy();
r.texExtent.width = r.texExtent.height = 2;
src.upload([new Uint8Array([235, 75, 36, 255, 65, 163, 141, 255, 68, 79, 167, 255, 235, 196, 76, 255])], [r]);
const a = src.acquire({ scope: app.session, sampler: sampler(g.Filter.POINT) });
B = src.acquire({ sampler: sampler(g.Filter.LINEAR) });
if (a.texture !== B.texture) throw Error('source allocation differs');
bind(mat, a);
clock = cc.createStepClock();
clock.begin();
await frames();
await display('A');
async function handoff() {
    clock.end();
    receiptA = await app.releaseScene();
    if (src.state.destroyed || src.state.leases !== 1 || !src.state.ownerReleased || receiptA.status !== 'released')
        throw Error('A did not retire cleanly');
    const matB = newScene('B');
    app.session.own(() => B.release(), 'EX02 successor texture lease');
    bind(matB, B);
    clock = cc.createStepClock();
    clock.begin();
    await frames();
    await display('B');
}
async function retire() {
    clock.end();
    receiptB = await app.releaseScene();
    if (!src.state.destroyed || src.state.leases !== 0 || receiptB.status !== 'released')
        throw Error('B did not release the underlying allocation');
    await display('retired');
}
function run(fn) {
    if (busy) return;
    busy = true;
    Promise.resolve()
        .then(fn)
        .catch((e) => {
            window.materialError = String(e);
            $('status').textContent = String(e);
        })
        .finally(() => (busy = false));
}
$('handoff').onclick = () => run(handoff);
$('retire').onclick = () => run(retire);
$('reset').onclick = async () => {
    if (busy) return;
    busy = true;
    try {
        if (phase !== 'retired') {
            clock.end();
            await app.releaseScene();
        }
        B.release();
        await app.close();
        location.reload();
    } catch (e) {
        window.materialError = String(e);
        $('status').textContent = String(e);
        busy = false;
    }
};
