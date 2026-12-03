import * as C from 'cocosair';
import { FPS, CONTACT, haloAt, dropAt, sampleRain } from './phases.mjs';
const app = await C.createAirApp({ canvas: '#GameCanvas' });
C.director.root.pipeline.pipelineSceneData.isHDR = false;
const scene = new C.Scene('VFX timing laboratory'),
    cameraNode = new C.Node('Fixed review camera');
scene.addChild(cameraNode);
cameraNode.setPosition(0, 0, 5);
const camera = cameraNode.addComponent(C.Camera);
camera.projection = C.Camera.ProjectionType.ORTHO;
camera.orthoHeight = 1;
camera.clearFlags = C.Camera.ClearFlag.SOLID_COLOR;
camera.clearColor = new C.Color(13, 24, 40, 255);
const root = new C.Node('VFX geometry');
scene.addChild(root);
const clock = C.createStepClock({ frameRate: FPS });
const owned = [];
function mesh(name, points, indices, color) {
    const n = new C.Node(name);
    root.addChild(n);
    const renderer = n.addComponent(C.MeshRenderer),
        m = new C.Material();
    m.initialize({ effectName: 'builtin-unlit' });
    m.setProperty('mainColor', new C.Color(...color, 255));
    const g = C.utils.createMesh({ positions: points.flat(), indices });
    renderer.mesh = g;
    renderer.setMaterial(m, 0);
    owned.push(m, g);
    return { n, m };
}
function band(name, inner, outer, rx, ry, color, z = 0.1) {
    const points = [],
        indices = [];
    for (let k = 0; k <= 72; k++) {
        const a = (k * Math.PI) / 36;
        for (const r of [inner, outer]) points.push([r * rx * Math.cos(a), r * ry * Math.sin(a), z]);
        if (k > 0) {
            const i = 2 * k;
            indices.push(i - 2, i - 1, i, i, i - 1, i + 1, i, i - 1, i - 2, i + 1, i - 1, i);
        }
    }
    return mesh(name, points, indices, color);
}
function rect(name, x, y, w, h, z, color) {
    return mesh(
        name,
        [
            [x - w, y - h, z],
            [x + w, y - h, z],
            [x + w, y + h, z],
            [x - w, y + h, z],
        ],
        [0, 1, 2, 0, 2, 3, 2, 1, 0, 3, 2, 0],
        color,
    );
}
const ground = -0.53;
rect('Dark slate ground', 0, ground - 0.2, 1.65, 0.2, 0, [22, 38, 53]);
rect('Ground contact axis', 0, ground, 1.65, 0.003, 0.01, [50, 80, 96]);
const glow = band('Outer halo', 0.88, 1.08, 0.66, 0.31, [10, 59, 60], 0.09);
const line = band('Inner halo', 0.965, 1, 0.68, 0.31, [210, 250, 237], 0.15);
const paths = Array.from({ length: 14 }, (_, i) =>
    band('Seeded halo mote ' + i, 0.1, 1, 0.013, 0.013, [114, 240, 190], 0.16),
);
const drop = band('Water drop', 0.04, 1, 0.035, 0.088, [139, 226, 255], 0.15);
const splash = band('Splash wake', 0.86, 1, 0.25, 0.08, [101, 217, 255], 0.16);
const beads = Array.from({ length: 9 }, (_, i) =>
    band('Splash bead ' + i, 0.04, 1, 0.015, 0.019, [168, 235, 255], 0.18),
);
const active = (o, x) => {
    o.n.active = x;
};
const color = (o, r, g, b) => o.m.setProperty('mainColor', new C.Color(r, g, b, 255));
const pick = (i, seed) => ((Math.imul(i + 1, 2246822519) ^ Math.imul(seed, 3266489917)) >>> 0) / 4294967296;
let kind = 'halo',
    tick = 0,
    hits = 0,
    updates = 0,
    seed = 37,
    dead = false,
    control = 'none',
    playing = false;
function paint() {
    const a = control === 'constant-halo' && kind === 'halo' ? 1 : haloAt(tick);
    const isHalo = kind === 'halo' && a > 0;
    [glow, line, ...paths].forEach((o) => active(o, isHalo));
    if (isHalo) {
        const size = 0.94 + 0.1 * Math.min(1, tick / 18);
        glow.n.setScale(size, size, 1);
        line.n.setScale(size, size, 1);
        line.n.setPosition(0, -0.12, 0);
        glow.n.setPosition(0, -0.12, 0);
        color(glow, Math.round(a * 31), Math.round(a * 127), Math.round(a * 110));
        color(line, Math.round(a * 183), Math.round(a * 255), Math.round(a * 216));
        for (let i = 0; i < paths.length; i++) {
            const v = pick(i, seed),
                ang = i * 2.39996,
                shimmer = 0.66 + 0.34 * Math.sin(i * 2 + tick * 0.22) ** 2;
            const q = paths[i];
            q.n.setPosition(
                Math.cos(ang) * (0.22 + v * 0.55),
                -0.28 + Math.sin(ang) * 0.22 + (tick / 60) * (0.46 + v),
                0,
            );
            color(q, Math.round(a * shimmer * 114), Math.round(a * shimmer * 240), Math.round(a * shimmer * 190));
        }
    }
    const rain = kind === 'rain',
        hitTick = control === 'early-rain' ? 16 : CONTACT;
    const p = dropAt(tick),
        rAge = (tick - hitTick) / 60;
    active(drop, rain && tick > 0 && tick < hitTick);
    if (drop.n.active) drop.n.setPosition(p.x, ground + p.y + 0.088, 0);
    const wet = rain && rAge > 0 && rAge < 0.28;
    [splash, ...beads].forEach((o) => active(o, wet));
    if (wet) {
        const size = 0.38 + rAge * 3.6,
            fade = 1 - rAge / 0.28;
        splash.n.setPosition(0, ground, 0);
        splash.n.setScale(size, size, 1);
        color(splash, Math.round(80 * fade), Math.round(220 * fade), Math.round(250 * fade));
        for (let i = 0; i < beads.length; i++) {
            const r = pick(i, seed),
                side = i % 2 ? 1 : -1,
                q = beads[i];
            q.n.setPosition(
                side * rAge * (0.65 + 1.1 * r),
                ground + Math.max(0, rAge * (0.95 + r) - 4 * rAge * rAge),
                0,
            );
            color(q, Math.round(145 * fade), Math.round(235 * fade), Math.round(255 * fade));
        }
    }
}
class Replay extends C.Component {
    update(dt) {
        updates++;
        if (!(dt > 0) || tick >= 36) return;
        const before = tick++;
        if (kind === 'rain' && sampleRain(before, tick)) hits++;
        if (kind === 'rain' && control === 'duplicate-rain' && tick === 19) hits++;
        paint();
    }
}
root.addComponent(Replay);
app.run(scene);
clock.begin();
const status = document.querySelector('#status');
const snapshot = () => ({
    kind,
    tick,
    hits,
    updates,
    step: clock.stepped,
    seed,
    drop: kind === 'rain' && tick > 0 && tick < CONTACT ? dropAt(tick) : null,
});
function reset(mode, negative = 'none') {
    if (mode !== 'halo' && mode !== 'rain') throw Error('unknown fixture');
    if (!['none', 'constant-halo', 'early-rain', 'duplicate-rain'].includes(negative)) throw Error('unknown control');
    kind = mode;
    control = negative;
    tick = hits = 0;
    paint();
}
window.vfxReview = {
    snapshot,
    async reset(mode, negative) {
        reset(mode, negative);
        await clock.step(0);
        return snapshot();
    },
    async seekHalo(next) {
        if (kind !== 'halo' || !Number.isInteger(next) || next < 0 || next > 36) throw Error('invalid analytic seek');
        tick = next;
        paint();
        await clock.step(0);
        return snapshot();
    },
    async advance(next) {
        if (!Number.isInteger(next) || next < tick || next > 36) throw Error('invalid replay target');
        while (tick < next) await clock.step(1 / FPS);
        return snapshot();
    },
    async draw() {
        await clock.step(0);
        return snapshot();
    },
    async dispose() {
        if (dead) return;
        dead = true;
        clock.end();
        try {
            await app.releaseScene();
        } finally {
            owned.forEach((x) => x.destroy());
            await app.close();
        }
    },
};
async function preview(mode) {
    if (playing || dead) return;
    playing = true;
    try {
        await vfxReview.reset(mode);
        for (let i = 1; i <= 36 && !dead; i++) {
            await vfxReview.advance(i);
            await new Promise((r) => setTimeout(r, 1000 / FPS));
        }
        status.textContent = 'Preview played · ' + mode;
    } finally {
        playing = false;
    }
}
document.querySelector('#halo').onclick = () => void preview('halo');
document.querySelector('#rain').onclick = () => void preview('rain');
await vfxReview.reset('halo');
status.textContent = 'Ready';
