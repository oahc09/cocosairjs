import * as cc from 'cocosair';
const $ = (id) => document.getElementById(id);
const canvas = $('GameCanvas'),
    settings = new URLSearchParams(location.search);
if (settings.get('renderer') === 'webgpu')
    throw Error('This HDR post-process requires WebGL2; reopen without renderer=webgpu.');
const app = await cc.createAirApp({
    canvas,
    renderer: 'webgl2',
    screenMode: 'container',
    container: '#stage',
    pixelRatioCap: 1,
});
window.__airApp = app;
const scene = new cc.Scene('Lumen Observatory'),
    cameraNode = new cc.Node('Observatory camera');
scene.addChild(cameraNode);
cameraNode.setPosition(0, 0, 3);
const camera = cameraNode.addComponent(cc.Camera);
Object.assign(camera, {
    projection: cc.Camera.ProjectionType.ORTHO,
    orthoHeight: 1,
    near: 0.1,
    far: 10,
    clearFlags: cc.Camera.ClearFlag.SOLID_COLOR,
    clearColor: new cc.Color(0, 0, 0, 0),
    visibility: cc.Layers.Enum.DEFAULT,
});
const fx = cc.createAirScreenEffect({
    name: 'lumen-observatory-source',
    constants: ['sourceParams', 'optics'],
    body: `
void main(){
    vec2 uv=gl_FragCoord.xy/sourceParams.xy;
    vec2 ratio=vec2(sourceParams.x/sourceParams.y,1.);
    bool dense=sourceParams.z>0.5 && sourceParams.z<1.5;
    vec2 center=vec2(sourceParams.z>1.5?.012:.5+.1*sin(sourceParams.w),.5+.07*cos(sourceParams.w));
    vec2 xy=(uv-center)*ratio;
    if(dense) xy=(fract((uv+vec2(.02*sin(sourceParams.w),.015*cos(sourceParams.w)))*vec2(6.,3.))-.5)*vec2(ratio.x/6.,1./3.);
    float r=length(xy), ang=atan(xy.y,xy.x);
    float s=dense?.54:1.;
    r/=s;
    float disc=1.-smoothstep(.038,.044,r);
    float ring=1.-smoothstep(.001,.004,abs(r-.072));
    float spokes=(1.-smoothstep(.001,.003,abs(sin(ang*5.+sourceParams.w)) *r))*step(.077,r)*(1.-smoothstep(.089,.091,r));
    float alpha=max(disc,max(ring,spokes))*(optics.x>.5?.45:1.);
    vec3 lamp=mix(vec3(0.12,3.0,2.48),vec3(5.8,1.22,.24),.5+.5*cos(ang-sourceParams.w+2.*sin(r*70.)));
    vec2 grid=abs(fract(uv*vec2(54.,28.))-.5);
    float gr=smoothstep(.47,.5,max(grid.x,grid.y));
    vec3 background=mix(vec3(.008,.017,.027),vec3(.022,.048,.063),gr);
    float A=optics.x>.5?alpha:1.;
    cc_FragColor=vec4(lamp*alpha+(optics.x>.5?vec3(0.):background*(1.-alpha)),A);
}`,
});
const mat = new cc.Material();
mat.initialize({ effectAsset: fx });
const quad = new cc.Node('Beacon field');
scene.addChild(quad);
const mesh = cc.utils.createMesh({
    positions: [-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0],
    uvs: [0, 0, 1, 0, 0, 1, 1, 1],
    indices: [0, 1, 2, 1, 3, 2],
});
const draw = quad.addComponent(cc.MeshRenderer);
draw.mesh = mesh;
draw.setSharedMaterial(mat, 0);
app.run(scene);
const clock = cc.createStepClock();
clock.begin();
const gl = canvas.getContext('webgl2');
let post,
    signature = '',
    seed = 7,
    closed = false,
    tail = Promise.resolve(),
    revision = 0,
    last;
function declaredBounds() {
    if (!$('roi').checked || $('mode').value === 'reference') return null;
    const f = $('field').value,
        w = canvas.width,
        h = canvas.height,
        phase = seed * 0.83;
    const cx = f === 'edge' ? 0.012 : 0.5 + 0.1 * Math.sin(phase),
        cy = 0.5 + 0.07 * Math.cos(phase);
    const dx = (0.093 * h) / w + 2 / w,
        dy = 0.093 + 2 / h;
    const screen = f === 'dense' ? [0, 0, 1, 1] : [cx - dx, cy - dy, cx + dx, cy + dy];
    const inv = camera.camera.matViewProjInv;
    const point = (x, y) => cc.Vec3.transformMat4(new cc.Vec3(), new cc.Vec3(2 * x - 1, 2 * y - 1, 0), inv);
    const a = point(screen[0], screen[1]),
        b = point(screen[2], screen[3]);
    return [
        {
            center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 },
            halfExtents: { x: Math.abs(b.x - a.x) / 2, y: Math.abs(b.y - a.y) / 2, z: 0 },
            opaque: !$('alpha').checked,
        },
    ];
}
async function render() {
    if (closed) return;
    const f = $('field').value,
        m = $('mode').value,
        r = Number($('radius').value);
    const exposure = Number($('exposure').value),
        id = [m, r, canvas.width, canvas.height].join(':');
    // Rebuild only when structural settings change; exposure is a live control.
    if (id !== signature) {
        post?.dispose();
        post = cc.createAirPostProcess(camera, {
            toneMapping: 'aces',
            exposure,
            bloom: { enabled: true, intensity: 0.66, threshold: 0.45, softKnee: 0 },
            ...(m === 'legacy' ? {} : { gaussianGlow: { sigma: r / 2.7, radius: r, mode: m, bounds: declaredBounds } }),
        });
        signature = id;
    } else if (post.info.settings.exposure !== exposure) post.setOptions({ exposure });
    const w = post.info.width,
        h = post.info.height;
    quad.setScale(w / h, 1, 1);
    mat.setProperty('sourceParams', new cc.Vec4(w, h, ['sparse', 'dense', 'edge'].indexOf(f), seed * 0.83));
    mat.setProperty('optics', new cc.Vec4(+$('alpha').checked, 0, 0, 0));
    await clock.step(1 / 60);
    await clock.step(1 / 60);
    gl.finish();
    const g = post.info.gaussianGlow;
    last = {
        revision: ++revision,
        seed,
        field: f,
        mode: m,
        exposure,
        dimensions: [w, h],
        taps: g?.taps ?? null,
        reference: g?.referenceTaps ?? null,
        reason: g?.coverage?.reason ?? 'legacy',
        pixels: g?.shadedPixels ?? null,
        whole: w * h * 3,
        error: gl.getError(),
    };
    $('status').textContent =
        m === 'legacy'
            ? 'Original multiscale bloom · seed ' + seed
            : 'Linear HDR · ' +
              g.taps +
              '/' +
              g.referenceTaps +
              ' taps per axis · ' +
              last.reason +
              ' · ' +
              g.shadedPixels.toLocaleString() +
              ' shaded pixels · seed ' +
              seed;
    return last;
}
function schedule() {
    return (tail = tail.then(render).catch((e) => {
        $('status').textContent = 'Unavailable: ' + e.message;
        throw e;
    }));
}
function reset() {
    seed = 7;
    $('mode').value = 'legacy';
    $('field').value = 'sparse';
    $('radius').value = '10';
    $('exposure').value = '1';
    $('alpha').checked = false;
    $('roi').checked = true;
    return schedule();
}
for (const id of ['field', 'mode', 'radius', 'exposure', 'roi', 'alpha']) $(id).addEventListener('input', schedule);
$('seed').onclick = () => {
    seed = (17 * seed + 11) % 997;
    return schedule();
};
$('reset').onclick = reset;
await schedule();
let resizeTimer;
const observer = new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
        if (!closed) schedule();
    }, 80);
});
observer.observe($('stage'));
async function dispose() {
    if (closed) return;
    closed = true;
    observer.disconnect();
    clearTimeout(resizeTimer);
    await tail;
    post.dispose();
    draw.mesh = null;
    mesh.destroy();
    mat.destroy();
    quad.destroy();
    fx.destroy();
    clock.end();
    await app.close();
    return post.info.disposed;
}
window.__glowLab = { state: () => last, settled: () => tail, dispose };
window.addEventListener('pagehide', () => void dispose(), { once: true });
