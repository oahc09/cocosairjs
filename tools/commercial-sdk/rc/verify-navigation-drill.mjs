// CPU witness against the actual installed navigation drill source. The shipping campaign is open-field.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
const [installedExample, output] = process.argv.slice(2);
const source = path.resolve(installedExample, 'rules/grid-navigation.js');
const { CrowdNavigation } = await import(pathToFileURL(source).href);
const cfg = { width: 400, height: 300, cellSize: 20, radius: 5 };
const agents = Array.from({ length: 20 }, (_, i) => ({ id: i, x: 30 + (i % 4) * 22, y: 50 + Math.floor(i / 4) * 25 }));
const goal = { x: 370, y: 150 },
    wall = { id: 'wall', x: 190, y: 0, width: 20, height: 300 };
const nav = new CrowdNavigation(cfg, agents, [], goal);
const startRoute = nav.route(0);
assert(startRoute.length > 0);
const start = nav.snapshot();
assert.equal(nav.setObstacles([wall]), true);
assert.equal(nav.route(0).length, 0);
for (let i = 0; i < 10; i++) {
    const r = nav.step(5);
    assert.equal(r.unreachable, agents.length);
    assert(r.moves.every((m) => m.from.x === m.to.x && m.from.y === m.to.y));
}
const blocked = nav.snapshot();
assert.deepEqual(
    blocked.agents.map(({ id, x, y }) => ({ id, x, y })),
    start.agents.map(({ id, x, y }) => ({ id, x, y })),
);
assert(blocked.agents.every((a) => a.status === 'unreachable'));
const gap = { ...wall, height: 100 };
assert(nav.setObstacles([gap]));
const route = nav.route(0);
assert(route.length > 0);
let moves = 0,
    peerChecks = 0,
    crossed = 0,
    minDistance = Infinity;
// Independent swept-segment vs expanded obstacle check, not a call back to the implementation.
function enters(a, b, o) {
    const lo = { x: o.x - cfg.radius, y: o.y - cfg.radius },
        hi = { x: o.x + o.width + cfg.radius, y: o.y + o.height + cfg.radius };
    let t0 = 0,
        t1 = 1;
    for (const k of ['x', 'y']) {
        const d = b[k] - a[k];
        if (Math.abs(d) < 1e-12) {
            if (a[k] < lo[k] || a[k] > hi[k]) return false;
            continue;
        }
        const l = (lo[k] - a[k]) / d,
            h = (hi[k] - a[k]) / d;
        t0 = Math.max(t0, Math.min(l, h));
        t1 = Math.min(t1, Math.max(l, h));
        if (t0 > t1) return false;
    }
    return true;
}
for (let i = 0; i < 150; i++) {
    const r = nav.step(5);
    peerChecks += r.neighborChecks;
    moves += r.moving;
    for (const m of r.moves) assert.equal(enters(m.from, m.to, gap), false);
    const a = nav.snapshot().agents;
    for (let j = 0; j < a.length; j++)
        for (let k = j + 1; k < a.length; k++) {
            const d = Math.hypot(a[j].x - a[k].x, a[j].y - a[k].y);
            minDistance = Math.min(minDistance, d);
            assert(d >= cfg.radius * 2 - 1e-8);
        }
    crossed = Math.max(crossed, a.filter((p) => p.x > gap.x + gap.width + cfg.radius).length);
}
assert(crossed > 0);
assert(moves > 0);
assert(peerChecks > 0);
const result = {
    scope: 'Actual installed navigation drill CPU only; open-field commercial gameplay does not use this obstacle drill.',
    sourceSha256: createHash('sha256').update(fs.readFileSync(source)).digest('hex'),
    agents: agents.length,
    dtSteps: 160,
    unreachableStationary: agents.length * 10,
    routeBeforeWall: startRoute.length,
    routeAfterOpening: route.length,
    crossed,
    moves,
    peerChecks,
    minDistance,
};
fs.writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(result));
