const test = require('node:test'),
    assert = require('node:assert/strict'),
    { performance } = require('node:perf_hooks');
const fs = require('node:fs'),
    path = require('node:path'),
    os = require('node:os'),
    cp = require('node:child_process');
const repo = path.resolve(__dirname, '../..'),
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'air-grid-navigation-'));
const source = path.join(repo, 'tools/recipes/grid-navigation.ts');
const configFile = path.join(tmp, 'tsconfig.json');
fs.writeFileSync(
    configFile,
    JSON.stringify({
        compilerOptions: {
            strict: true,
            target: 'ES2020',
            module: 'CommonJS',
            lib: ['ES2020'],
            types: [],
            outDir: tmp,
            rootDir: path.dirname(source),
            noEmitOnError: true,
        },
        files: [source],
    }),
);
cp.execFileSync(process.execPath, [path.join(repo, 'node_modules/typescript/bin/tsc'), '--project', configFile], {
    stdio: 'inherit',
});
const { CrowdNavigation } = require(path.join(tmp, 'grid-navigation.js'));
const config = { width: 1152, height: 480, cellSize: 24, radius: 7 },
    goal = { x: 1068, y: 252 };
const top = { id: 'upper', x: 552, y: 0, width: 48, height: 180 },
    bottom = { id: 'lower', x: 552, y: 300, width: 48, height: 180 },
    gate = { id: 'gate', x: 552, y: 180, width: 48, height: 120 };
const open = [top, bottom],
    closed = [...open, gate],
    agents = (n) =>
        Array.from({ length: n }, (_, i) => ({ id: i + 1, x: 12 + (i % 20) * 18, y: 12 + Math.floor(i / 20) * 18 }));
const steps = (nav, n, s = 4.5) => Array.from({ length: n }, () => nav.step(s));
function inside(p, o, r) {
    return p.x >= o.x - r && p.x <= o.x + o.width + r && p.y >= o.y - r && p.y <= o.y + o.height + r;
}
function orient(a, b, c) {
    return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}
function cross(a, b, c, d) {
    const e = 1e-9;
    if (
        Math.max(a.x, b.x) + e < Math.min(c.x, d.x) ||
        Math.max(c.x, d.x) + e < Math.min(a.x, b.x) ||
        Math.max(a.y, b.y) + e < Math.min(c.y, d.y) ||
        Math.max(c.y, d.y) + e < Math.min(a.y, b.y)
    )
        return false;
    return orient(a, b, c) * orient(a, b, d) <= e && orient(c, d, a) * orient(c, d, b) <= e;
}
function obstacleCross(a, b, o, r) {
    if (inside(a, o, r) || inside(b, o, r)) return true;
    const p = [
        { x: o.x - r, y: o.y - r },
        { x: o.x + o.width + r, y: o.y - r },
        { x: o.x + o.width + r, y: o.y + o.height + r },
        { x: o.x - r, y: o.y + o.height + r },
    ];
    return p.some((v, i) => cross(a, b, v, p[(i + 1) % 4]));
}
function sweptCircle(p, a, b) {
    const dx = b.x - a.x,
        dy = b.y - a.y,
        n = dx * dx + dy * dy,
        t = n ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / n)) : 0;
    return (p.x - a.x - t * dx) ** 2 + (p.y - a.y - t * dy) ** 2;
}
function oracle(before, tick, maxStep) {
    const current = new Map(before.agents.map((x) => [x.id, x])),
        r = before.config.radius;
    assert.equal(tick.moves.length, current.size);
    for (const m of tick.moves) {
        const from = current.get(m.id);
        assert.deepEqual(m.from, { x: from.x, y: from.y });
        assert(Math.hypot(m.to.x - m.from.x, m.to.y - m.from.y) <= maxStep + 1e-8);
        assert(m.to.x >= r && m.to.x <= before.config.width - r && m.to.y >= r && m.to.y <= before.config.height - r);
        for (const o of before.obstacles) assert(!obstacleCross(m.from, m.to, o, r), 'swept wall clearance');
        for (const peer of current.values())
            if (peer.id !== m.id) assert(sweptCircle(peer, m.from, m.to) >= 4 * r * r - 1e-6, 'swept agent clearance');
        current.set(m.id, { ...m.to, id: m.id });
    }
    return [...current.values()].sort((a, b) => a.id - b.id);
}
test('A* shortest 4-connected route against independent cell graph', () => {
    const n = new CrowdNavigation(config, [{ id: 1, x: 108, y: 108 }], open, goal),
        path = n.route(1);
    assert(path.length > 2);
    const w = config.width / config.cellSize,
        h = config.height / config.cellSize,
        N = w * h,
        center = (i) => ({ x: ((i % w) + 0.5) * 24, y: (Math.floor(i / w) + 0.5) * 24 }),
        loc = (p) => Math.floor(p.y / 24) * w + Math.floor(p.x / 24);
    const start = loc(path[0]),
        dest = loc(goal),
        queue = [start],
        dist = new Map([[start, 0]]);
    for (let i = 0; i < queue.length; i++) {
        const v = queue[i],
            x = v % w,
            y = Math.floor(v / w);
        for (const u of [x > 0 ? v - 1 : -1, x < w - 1 ? v + 1 : -1, y > 0 ? v - w : -1, y < h - 1 ? v + w : -1])
            if (u >= 0 && u < N && !dist.has(u) && !open.some((o) => obstacleCross(center(v), center(u), o, 7))) {
                queue.push(u);
                dist.set(u, dist.get(v) + 1);
            }
    }
    assert.equal(path.length - 3, dist.get(dest));
    for (let i = 1; i < path.length; i++) assert(open.every((o) => !obstacleCross(path[i - 1], path[i], o, 7)));
});
test('thin wall off-center crossing blocked', () => {
    const c = { width: 120, height: 120, cellSize: 24, radius: 2 },
        a = [{ id: 1, x: 12, y: 60 }],
        g = { x: 108, y: 60 },
        wall = [{ id: 'thin', x: 47, y: 0, width: 1, height: 120 }],
        n = new CrowdNavigation(c, a, wall, g);
    assert.deepEqual(n.route(1), []);
    assert(steps(n, 10, 2).every((r) => r.unreachable === 1 && r.moving === 0));
    assert.deepEqual(n.snapshot().agents[0], { ...a[0], status: 'unreachable' });
});
test('closed gate unreachable freezes then open pursues, close again', () => {
    const n = new CrowdNavigation(config, agents(48), closed, goal),
        prior = n.snapshot().agents.map(({ status, ...a }) => a);
    assert(steps(n, 20).every((r) => r.unreachable === 48 && r.moving === 0));
    assert.deepEqual(
        n.snapshot().agents.map(({ status, ...a }) => a),
        prior,
    );
    assert.equal(n.setObstacles(open), true);
    const a = n.snapshot(),
        r = n.step(4.5);
    oracle(a, r, 4.5);
    assert(r.moving > 20);
    assert.equal(n.snapshot().revision, 1);
    assert.equal(n.setObstacles(closed), true);
    assert.equal(n.step(4.5).unreachable, 48);
});
test('reject occupied obstacle and malformed operations atomically', () => {
    const n = new CrowdNavigation(config, agents(10), open, goal),
        before = n.snapshot();
    assert.equal(n.setObstacles([...open, { id: 'bad', x: 5, y: 5, width: 10, height: 10 }]), false);
    assert.deepEqual(n.snapshot(), before);
    assert.throws(() => n.setObstacles([{ id: 'x', x: 0, y: 0, width: -1, height: 1 }]));
    assert.throws(() => n.step(8));
    assert.throws(() => n.setGoal({ x: 0, y: 0 }));
    assert.deepEqual(n.snapshot(), before);
});
test('blocked goal, arrival, input order independence and identical retry', () => {
    const a = agents(48),
        n = new CrowdNavigation(config, a, open, goal),
        m = new CrowdNavigation(config, [...a].reverse(), [...open].reverse(), goal);
    for (let i = 0; i < 70; i++) {
        if (i === 20) {
            n.setGoal({ x: 580, y: 80 });
            m.setGoal({ x: 580, y: 80 });
        }
        if (i === 30) {
            n.setGoal(goal);
            m.setGoal(goal);
        }
        const u = n.step(4.5),
            v = m.step(4.5);
        assert.deepEqual(u, v);
        if (i >= 20 && i < 30) assert.equal(u.unreachable, 48);
    }
    assert.deepEqual(n.snapshot(), m.snapshot());
    const one = new CrowdNavigation(config, [{ id: 1, x: 1040, y: 252 }], [], goal);
    steps(one, 30, 4.5);
    const q = one.snapshot();
    assert.equal(q.agents[0].status, 'arrived');
    for (let i = 0; i < 10; i++) assert.equal(one.step(4.5).arrived, 1);
    assert.deepEqual(one.snapshot().agents, q.agents);
});
test('single pursuer routes and reaches goal with independently checked swept segments', () => {
    const n = new CrowdNavigation(config, [{ id: 1, x: 108, y: 60 }], open, goal);
    let arrived = false;
    for (let i = 0; i < 500; i++) {
        const before = n.snapshot(),
            r = n.step(4.5);
        oracle(before, r, 4.5);
        if (r.arrived) {
            arrived = true;
            break;
        }
    }
    assert(arrived);
    assert(n.snapshot().agents[0].x > 600);
});
test('500 agents 150 fixed ticks independently verify swept collision and progress', () => {
    const nav = new CrowdNavigation(config, agents(500), open, goal);
    let moving = 0,
        checks = 0,
        elapsed = 0,
        maxMs = 0;
    const times = [];
    const initial = nav.snapshot();
    for (let i = 0; i < 150; i++) {
        const before = nav.snapshot(),
            t = performance.now(),
            r = nav.step(4.5),
            dt = performance.now() - t;
        elapsed += dt;
        maxMs = Math.max(maxMs, dt);
        times.push(dt);
        moving += r.moving;
        checks += r.neighborChecks;
        const expected = oracle(before, r, 4.5);
        assert.deepEqual(
            nav.snapshot().agents.map(({ status, ...a }) => a),
            expected,
        );
    }
    const end = nav.snapshot(),
        crossed = end.agents.filter((x) => x.x > 600).length,
        progress = end.agents.reduce((a, b, i) => a + b.x - initial.agents[i].x, 0);
    assert(crossed > 0);
    assert(progress > 10000);
    assert(checks < 150 * 500 * 100);
    const sorted = times.sort((a, b) => a - b);
    console.log(
        'NAV_PRESSURE ' +
            JSON.stringify({
                agents: 500,
                ticks: 150,
                crossed,
                progress,
                moving,
                neighborChecks: checks,
                meanMs: elapsed / 150,
                p95Ms: sorted[Math.floor(sorted.length * 0.95)],
                maxMs,
                scope: 'Node rules only; not target hardware',
            }),
    );
});
test('navigation route and snapshot copies cannot mutate cached field centers', () => {
    const nav = new CrowdNavigation(config, [{ id: 1, x: 108, y: 60 }], open, goal);
    const reference = nav.route(1);
    const exposed = nav.route(1);
    exposed[1].x = 9999;
    exposed.at(-1).x = 0;
    const snap = nav.snapshot();
    snap.agents[0].x = 9999;
    snap.obstacles[0].x = 0;
    assert.deepEqual(nav.route(1), reference);
    assert.equal(nav.snapshot().agents[0].x, 108);
});
