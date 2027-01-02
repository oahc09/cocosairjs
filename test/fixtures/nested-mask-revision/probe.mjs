// Reconstructed after the original Dot workspace reset. Re-execute the strict oracle.
import * as cc from '/build/cocosair.module.js';
const q = new URL(location.href).searchParams,
    backend = q.get('backend'),
    dpr = Number(q.get('dpr') || 1),
    W = Number(q.get('width') || 364),
    H = Number(q.get('height') || 384),
    canvas = document.querySelector('canvas');
const app = await cc.createAirApp({ canvas, renderer: backend, pixelRatioCap: dpr });
const dev = cc.director.root.device;
cc.director.root.pipeline.pipelineSceneData.isHDR = false;
const scene = new cc.Scene('EX04 dynamic mask'),
    layer = cc.Layers.Enum.UI_2D;
const root = new cc.Node('UI root');
root.layer = layer;
root.addComponent(cc.RenderRoot2D);
scene.addChild(root);
function camera(name, priority) {
    const n = new cc.Node(name);
    scene.addChild(n);
    n.setPosition(0, 0, 1000);
    const c = n.addComponent(cc.Camera);
    c.projection = cc.Camera.ProjectionType.ORTHO;
    c.orthoHeight = H / 2;
    c.near = 1;
    c.far = 2000;
    c.clearFlags = cc.Camera.ClearFlag.SOLID_COLOR;
    c.clearColor = new cc.Color(10, 20, 30, 255);
    c.visibility = layer;
    c.priority = priority;
    return c;
}
const main = camera('main', 1),
    off = camera('mask target', 0),
    rw = Math.round(W * dpr),
    rh = Math.round(H * dpr);
const target = new cc.RenderTexture();
target.initialize({ width: rw, height: rh });
off.targetTexture = target;
const panel = new cc.Node('mutable mask');
panel.layer = layer;
panel.addComponent(cc.UITransform).setContentSize(280, 280);
root.addChild(panel);
const mask = panel.addComponent(cc.Mask);
mask.type = cc.Mask.Type.GRAPHICS_STENCIL;
const shape = mask.subComp;
const inner = new cc.Node('inner mask');
inner.layer=layer;
inner.addComponent(cc.UITransform).setContentSize(280,280);
panel.addChild(inner);
let innerMask=null, innerShape=null;
const child = new cc.Node('nested clipped content');
child.layer=layer;
child.addComponent(cc.UITransform).setContentSize(280,280);
inner.addChild(child);
const paint=child.addComponent(cc.Graphics);
paint.fillColor=new cc.Color(240,32,32,255);
paint.fillRect(-140,-140,280,280);
function installInner() {
    innerMask=inner.addComponent(cc.Mask);
    innerMask.type=cc.Mask.Type.GRAPHICS_STENCIL;
    innerShape=innerMask.subComp;
}
const input = [];
for (const type of [cc.Node.EventType.TOUCH_START, cc.Node.EventType.TOUCH_END, cc.Node.EventType.TOUCH_CANCEL]) {
    panel.on(type, (e) => input.push(['capture', e.type, e.eventPhase]), null, true);
    child.on(type, (e) => input.push(['target', e.type, e.eventPhase]));
    panel.on(type, (e) => input.push(['bubble', e.type, e.eventPhase]));
}
const circle = (r) =>
    Array.from({ length: 64 }, (_, i) => [r * Math.cos((i * Math.PI) / 32), r * Math.sin((i * Math.PI) / 32)]);
const arc = (r, a, b, n) =>
    Array.from({ length: n + 1 }, (_, i) => [r * Math.cos(a + ((b - a) * i) / n), r * Math.sin(a + ((b - a) * i) / n)]);
const polygons = {
    circle: circle(100),
    small: circle(55),
    sector: [...arc(112, 0, Math.PI * 1.45, 48), ...arc(45, Math.PI * 1.45, 0, 48)],
    empty: [],
};
const rect=(l,b,r,t)=>[[l,b],[r,b],[r,t],[l,t]];
const states={
    'outer-only':{outer:polygons.circle,inner:null},
    'insert-inner-live':{outer:polygons.circle,inner:rect(-28,-90,112,90)},
    'inner-shrink':{outer:polygons.circle,inner:rect(-10,-42,56,42)},
    'inner-inverted':{outer:polygons.circle,inner:rect(-10,-42,56,42),inverted:true},
    'outer-shrink':{outer:polygons.small,inner:rect(-10,-42,56,42),inverted:true},
    'inner-disabled':{outer:polygons.small,inner:rect(-10,-42,56,42),disabled:true},
    'inner-reenabled':{outer:polygons.small,inner:rect(-10,-42,56,42)},
    'inner-removed':{outer:polygons.small,inner:null,remove:true},
    'reattached':{outer:polygons.circle,inner:rect(-28,-90,112,90)},
};
let expected=[], innerExpected=null,innerInverted=false,innerDisabled=false;
function pathfill(g, poly) {g.clear();if(poly?.length){g.moveTo(...poly[0]);for(let i=1;i<poly.length;i++)g.lineTo(...poly[i]);g.close();g.fill();}}
function draw(key) {
    const s=states[key], sameOuter=expected===s.outer,sameInner=innerExpected===s.inner;
    expected=s.outer;innerExpected=s.inner;innerInverted=!!s.inverted;innerDisabled=!!s.disabled;
    if(!sameOuter)pathfill(shape,expected);
    if(s.remove){innerMask.destroy();innerMask=null;innerShape=null;}
    if(s.inner&&!innerMask){installInner();}
    if(innerMask){innerMask.enabled=!innerDisabled;innerMask.inverted=innerInverted;if(!sameInner||key==='inner-reenabled')pathfill(innerShape,innerExpected);}
    return {outer:panel.position.toString(),inner:inner.position.toString(),scale:panel.scale.toString()};
}
function contains(p, x, y) {
    let hit = false;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
        const [ax, ay] = p[i],
            [bx, by] = p[j];
        if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
    }
    return hit;
}
// Independent scanline polygon oracle and segment-distance edge mask. Native
// viewport aspect uses the actual rounded RT size, not a CSS approximation.
const pixelStep = H / rh;
const worldX = (x) => (x + 0.5 - rw / 2) * pixelStep;
const worldY = (y) => (rh / 2 - y - 0.5) * pixelStep;
const edgeBand = 2.5 / dpr;
function markPolygonEdges(poly) {
    const result = new Uint8Array(rw * rh);
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [ax, ay] = poly[j],
            [bx, by] = poly[i],
            dx = bx - ax,
            dy = by - ay,
            length = dx * dx + dy * dy;
        if (!length) continue;
        const x0 = Math.max(0, Math.floor((Math.min(ax, bx) - edgeBand) / pixelStep + rw / 2 - 0.5));
        const x1 = Math.min(rw - 1, Math.ceil((Math.max(ax, bx) + edgeBand) / pixelStep + rw / 2 - 0.5));
        const y0 = Math.max(0, Math.floor(rh / 2 - 0.5 - (Math.max(ay, by) + edgeBand) / pixelStep));
        const y1 = Math.min(rh - 1, Math.ceil(rh / 2 - 0.5 - (Math.min(ay, by) - edgeBand) / pixelStep));
        for (let y = y0; y <= y1; y++)
            for (let x = x0; x <= x1; x++) {
                const wx = worldX(x),
                    wy = worldY(y);
                const t = Math.min(1, Math.max(0, ((wx - ax) * dx + (wy - ay) * dy) / length));
                const ex = wx - ax - t * dx,
                    ey = wy - ay - t * dy;
                if (ex * ex + ey * ey < edgeBand * edgeBand) result[y * rw + x] = 1;
            }
    }
    return result;
}
function scanline(poly, y) {
    const out = [];
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [ax, ay] = poly[i],
            [bx, by] = poly[j];
        if (ay > y !== by > y) out.push(((bx - ax) * (y - ay)) / (by - ay) + ax);
    }
    return out.sort((a, b) => a - b);
}
const intended = (x,y)=>Math.abs(x)<140&&Math.abs(y)<140&&contains(expected,x,y)&&
    (!innerExpected||innerDisabled||contains(innerExpected,x,y)!==innerInverted);
async function read() {
    if (dev.gl) {
        const raw = target.readPixels(),
            out = new Uint8Array(raw.length);
        for (let y = 0; y < rh; y++) out.set(raw.subarray((rh - 1 - y) * rw * 4, (rh - y) * rw * 4), y * rw * 4);
        return out;
    }
    const gpu = dev.nativeDevice,
        bpr = Math.ceil((rw * 4) / 256) * 256,
        buffer = gpu.createBuffer({ size: bpr * rh, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    try {
        const e = gpu.createCommandEncoder();
        e.copyTextureToBuffer(
            { texture: target.getGFXTexture().gpuTexture.gpuTexture },
            { buffer, bytesPerRow: bpr, rowsPerImage: rh },
            { width: rw, height: rh, depthOrArrayLayers: 1 },
        );
        gpu.queue.submit([e.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        const raw = new Uint8Array(buffer.getMappedRange()),
            out = new Uint8Array(rw * rh * 4);
        for (let y = 0; y < rh; y++) out.set(raw.subarray(y * bpr, y * bpr + rw * 4), y * rw * 4);
        return out;
    } finally {
        buffer.destroy();
    }
}
app.run(scene);
const clock = cc.createStepClock({ stepTimeoutMs: 10000 });
clock.begin();
const points = [
    [0, 0],
    [-45, 0],
    [40, 0],
    [75, 0],
    [120, 0],
    [90, 25],
    [-80, 40],
    [-70, -60],
    [0, 85],
    [105, -55],
    [135, 130],
];
async function inspect(key, opts) {
    const transform = draw(key, opts);
    dev.nativeDevice?.pushErrorScope('validation');
    for (let i=0;i<3;i++) await clock.step(1/60);
    const px = await read();
    let interior = 0,
        wrong = 0,
        edge = 0,
        edgeWrong = 0,
        red = 0,
        want = 0,
        firstMismatch = null;
    const edgeMask=markPolygonEdges(expected), innerEdges=innerExpected&&!innerDisabled?markPolygonEdges(innerExpected):null;
    for (let y = 0; y < rh; y++) {
        const wy=worldY(y);
        for (let x = 0; x < rw; x++) {
            const wx = worldX(x);
            const desired=intended(wx,wy);
            const i = (y * rw + x) * 4,
                actual = px[i] > 150 && px[i] > px[i + 1] * 2;
            red += actual;
            want += desired;
            const boundary =
                Math.abs(Math.abs(wx) - 140) < edgeBand ||
                Math.abs(Math.abs(wy) - 140) < edgeBand ||
                !!edgeMask?.[y*rw+x]||!!innerEdges?.[y*rw+x];
            if (boundary) {
                edge++;
                edgeWrong += desired !== actual;
            } else {
                interior++;
                if (desired !== actual) {
                    wrong++;
                    if (!firstMismatch) firstMismatch = { wx, wy, rgba: Array.from(px.slice(i, i + 4)), desired };
                }
            }
        }
    }
    const hits = points.map(([x, y]) => {
        const p = main.worldToScreen(new cc.Vec3(x, y, 0));
        return {
            x,
            y,
            want: intended(x, y),
            world: Math.abs(x)<140&&Math.abs(y)<140&&mask.isHit(new cc.Vec2(x,y))&&(!innerMask||innerDisabled||innerMask.isHit(new cc.Vec2(x,y))),
            screen: child.getComponent(cc.UITransform).hitTest(new cc.Vec2(p.x, p.y)),
        };
    });
    const glError = dev.gl?.getError() || 0,
        validation = (await dev.nativeDevice?.popErrorScope())?.message || null,
        hitPass = hits.every((p) => p.want === p.world && p.want === p.screen);
    if (q.get('frames') === '1') {
        const c = document.createElement('canvas');
        c.width = rw;
        c.height = rh;
        c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px), rw, rh), 0, 0);
        window.maskFrames ||= {};
        window.maskFrames[key] = c
            .toDataURL('image/png')
            .split(',')[1];
    }
    return {
        key,
        opts: opts || {},
        transform,
        interior,
        wrong,
        edge,
        edgeWrong,
        red,
        want,
        firstMismatch,
        hits,
        glError,
        validation,
        canvas: [canvas.width, canvas.height],
        rt: [rw, rh],
        status:
            wrong === 0 &&
            hitPass &&
            !glError &&
            !validation &&
            Math.abs(canvas.width - rw) <= 1 &&
            Math.abs(canvas.height - rh) <= 1
                ? 'PASS'
                : 'FAIL',
    };
}
window.maskProbe = {
    inspect,
    wanted: intended,
    draw,
    points,
    client(x, y) {
        const p = main.worldToScreen(new cc.Vec3(x, y, 0)),
            r = canvas.getBoundingClientRect();
        return { x: r.left + (p.x * r.width) / canvas.width, y: r.bottom - (p.y * r.height) / canvas.height };
    },
    logs() {
        const o = input.slice();
        input.length = 0;
        return o;
    },
    async close() {
        clock.end();
        target.destroy();
        await app.close();
    },
};
await clock.step(1 / 60);
window.maskReady = true;
