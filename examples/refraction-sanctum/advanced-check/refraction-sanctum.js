"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.REFRACTION_LEVELS = exports.RefractionPuzzle = exports.findPuzzleSolution = void 0;
const dirs = [{ x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }];
const slash = [1, 0, 3, 2], backslash = [3, 2, 1, 0];
const clone = (x) => JSON.parse(JSON.stringify(x));
const key = (p) => p.x + ',' + p.y;
function requirePuzzle(c, m) { if (!c)
    throw Error('Refraction sanctum: ' + m); }
function trace(level, pieces, open) {
    const lookup = new Map(pieces.map(p => [key(p), p])), walls = new Set(level.walls.map(key)), received = {}, sensed = {}, beams = [];
    const recv = new Map(level.receivers.map(r => [key(r), r])), sens = new Map(level.sensors.map(r => [key(r), r]));
    const queue = level.sources.map(s => ({ x: s.x, y: s.y, direction: s.direction, color: s.color }));
    const visited = new Set();
    let index = 0;
    while (index < queue.length) {
        const a = queue[index++], step = dirs[a.direction], p = { x: a.x + step.x, y: a.y + step.y };
        if (p.x < 0 || p.y < 0 || p.x >= level.width || p.y >= level.height)
            continue;
        const k = key(p) + '/' + a.direction + '/' + a.color;
        if (visited.has(k))
            continue;
        visited.add(k);
        beams.push({ from: { x: a.x, y: a.y }, to: p, direction: a.direction, color: a.color });
        const sensor = sens.get(key(p));
        if (sensor)
            sensed[sensor.id] = (sensed[sensor.id] || 0) | a.color;
        const r = recv.get(key(p));
        if (r) {
            received[r.id] = (received[r.id] || 0) | a.color;
            continue;
        }
        if (walls.has(key(p)))
            continue;
        const piece = lookup.get(key(p));
        if (piece?.kind === 'gate' && !open.has(piece.id))
            continue;
        if (piece?.kind === 'mirror' || piece?.kind === 'slider') {
            queue.push({ ...p, direction: (piece.orientation === 0 ? slash : backslash)[a.direction], color: a.color });
            continue;
        }
        if (piece?.kind === 'prism') {
            const left = ((a.direction + 3) % 4), right = ((a.direction + 1) % 4);
            if (a.color & 1)
                queue.push({ ...p, direction: piece.orientation === 0 ? left : right, color: 1 });
            if (a.color & 2)
                queue.push({ ...p, direction: a.direction, color: 2 });
            if (a.color & 4)
                queue.push({ ...p, direction: piece.orientation === 0 ? right : left, color: 4 });
            continue;
        }
        queue.push({ ...p, direction: a.direction, color: a.color });
    }
    return { received, sensed, beams };
}
function evaluate(level, pieces) {
    const open = new Set();
    let result = trace(level, pieces, open);
    for (let i = 0; i < pieces.length; i++) {
        let changed = false;
        for (const p of pieces)
            if (p.kind === 'gate' && !open.has(p.id)) {
                const sensor = level.sensors.find(s => s.id === p.sensor);
                if (((result.sensed[sensor.id] || 0) & sensor.mask) === sensor.mask) {
                    open.add(p.id);
                    changed = true;
                }
            }
        if (!changed)
            break;
        result = trace(level, pieces, open);
    }
    return { ...result, openGates: [...open].sort(), solved: level.receivers.every(r => ((result.received[r.id] || 0) & r.mask) === r.mask) };
}
function findPuzzleSolution(level, initial = level.pieces, maxVisited = 30000) {
    requirePuzzle(Number.isInteger(maxVisited) && maxVisited > 0 && maxVisited <= 100000, 'search limit');
    const sig = (pieces) => pieces.map(p => p.kind === 'gate' ? 'G' : p.x + ',' + p.y + ',' + p.orientation).join('|');
    const nodes = [{ pieces: clone(initial), parent: -1, command: null }], seen = new Set([sig(initial)]);
    const staticCells = new Set([...level.sources, ...level.receivers, ...level.sensors, ...level.walls].map(key));
    for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (evaluate(level, n.pieces).solved) {
            const solution = [];
            let at = i;
            while (nodes[at].parent >= 0) {
                solution.push(nodes[at].command);
                at = nodes[at].parent;
            }
            return { solution: solution.reverse(), visited: seen.size, limited: false };
        }
        for (let j = 0; j < n.pieces.length; j++) {
            const p = n.pieces[j];
            if (p.kind === 'gate')
                continue;
            const variants = [{ piece: { ...p, orientation: p.orientation === 0 ? 1 : 0 }, cmd: { kind: 'rotate', id: p.id } }];
            if (p.kind === 'slider')
                for (const delta of [-1, 1]) {
                    const next = { ...p };
                    next[p.axis] += delta;
                    if (next[p.axis] >= p.min && next[p.axis] <= p.max && !staticCells.has(key(next)) && !n.pieces.some((q, k) => k !== j && key(q) === key(next)))
                        variants.push({ piece: next, cmd: { kind: 'slide', id: p.id, delta } });
                }
            for (const v of variants) {
                const pieces = n.pieces.slice();
                pieces[j] = v.piece;
                const k = sig(pieces);
                if (seen.has(k))
                    continue;
                if (seen.size >= maxVisited)
                    return { solution: null, visited: seen.size, limited: true };
                seen.add(k);
                nodes.push({ pieces, parent: i, command: v.cmd });
            }
        }
    }
    return { solution: null, visited: seen.size, limited: false };
}
exports.findPuzzleSolution = findPuzzleSolution;
class RefractionPuzzle {
    constructor(level) {
        this.level = level;
        this.history = [];
        this.revision = 0;
        this.level = clone(level);
        this.pieces = clone(level.pieces);
        const inside = (p) => Number.isInteger(p.x) && Number.isInteger(p.y) && p.x >= 0 && p.y >= 0 && p.x < level.width && p.y < level.height;
        const all = [...level.sources, ...level.receivers, ...level.sensors, ...level.pieces, ...level.walls];
        requirePuzzle(all.every(inside), 'outside board');
        requirePuzzle(new Set(level.pieces.map(x => x.id)).size === level.pieces.length, 'duplicate piece');
        requirePuzzle(new Set(level.pieces.map(key)).size === level.pieces.length, 'piece overlap');
        requirePuzzle(level.pieces.every(p => p.kind !== 'gate' || level.sensors.some(s => s.id === p.sensor)), 'unknown sensor');
        requirePuzzle(level.pieces.every(p => p.kind !== 'slider' || p.min <= p[p.axis] && p[p.axis] <= p.max && p.min >= 0 && p.max < (p.axis === 'x' ? level.width : level.height)), 'slider rail');
    }
    snapshot() {
        return { level: this.level.id, revision: this.revision, pieces: clone(this.pieces), ...evaluate(this.level, this.pieces), history: clone(this.history) };
    }
    dispatch(c) {
        const p = this.pieces.find(v => v.id === c.id);
        requirePuzzle(p, 'unknown piece');
        if (c.kind === 'rotate') {
            requirePuzzle(p.kind === 'mirror' || p.kind === 'slider' || p.kind === 'prism', 'not rotatable');
            p.orientation = p.orientation === 0 ? 1 : 0;
        }
        else {
            requirePuzzle(c.kind === 'slide' && p.kind === 'slider' && (c.delta === 1 || c.delta === -1), 'not slidable');
            const next = { x: p.x, y: p.y };
            next[p.axis] += c.delta;
            requirePuzzle(next[p.axis] >= p.min && next[p.axis] <= p.max, 'rail end');
            const occupied = [...this.pieces.filter(q => q.id !== p.id), ...this.level.sources, ...this.level.receivers, ...this.level.sensors, ...this.level.walls];
            requirePuzzle(!occupied.some(q => key(q) === key(next)), 'blocked slider');
            p.x = next.x;
            p.y = next.y;
        }
        this.history.push(clone(c));
        this.revision++;
        return this.snapshot();
    }
    reset() { this.pieces = clone(this.level.pieces); this.history = []; this.revision = 0; return this.snapshot(); }
    hint() {
        if (this.snapshot().solved)
            return null;
        const prefix = this.history.every((c, i) => JSON.stringify(c) === JSON.stringify(this.level.solution[i]));
        return prefix && this.history.length < this.level.solution.length ? clone(this.level.solution[this.history.length]) : findPuzzleSolution(this.level, this.pieces).solution?.[0] ?? null;
    }
    save() { return { version: 1, level: this.level.id, commands: clone(this.history) }; }
    static restore(level, save) { requirePuzzle(save?.version === 1 && save.level === level.id && Array.isArray(save.commands) && save.commands.length <= 4096, 'save'); const run = new RefractionPuzzle(level); for (const c of save.commands)
        run.dispatch(c); return run; }
}
exports.RefractionPuzzle = RefractionPuzzle;
const m = (id, x, y, orientation) => ({ id, x, y, kind: 'mirror', orientation });
const sl = (id, x, y, orientation, axis, min, max) => ({ id, x, y, kind: 'slider', orientation, axis, min, max });
const pr = (id, x, y, orientation) => ({ id, x, y, kind: 'prism', orientation });
const g = (id, x, y, sensor) => ({ id, x, y, kind: 'gate', sensor });
const src = (x, y, direction, color) => ({ x, y, direction, color });
const r = (id, x, y, mask) => ({ id, x, y, mask });
const rot = (id) => ({ kind: 'rotate', id });
const slide = (id, delta) => ({ kind: 'slide', id, delta });
const make = (id, theme, en, zh, sources, receivers, pieces, solution, sensors = [], walls = []) => ({ id, theme, en, zh, width: 10, height: 9, sources, receivers, pieces, solution, sensors, walls });
exports.REFRACTION_LEVELS = [
    make('o1', 'obsidian', 'First Reflection', '初次折光', [src(0, 3, 1, 1)], [r('rx', 4, 0, 1)], [m('a', 4, 3, 1)], [rot('a')]),
    make('o2', 'obsidian', 'Sideways Path', '横向光路', [src(3, 0, 2, 2)], [r('rx', 9, 3, 2)], [m('a', 3, 3, 0)], [rot('a')]),
    make('o3', 'obsidian', 'Echo Corridor', '回声长廊', [src(0, 5, 1, 4)], [r('rx', 9, 2, 4)], [m('a', 3, 5, 1), m('b', 3, 2, 1)], [rot('a'), rot('b')]),
    make('o4', 'obsidian', 'Shifting Altar', '移位圣坛', [src(0, 4, 1, 1)], [r('rx', 4, 0, 1)], [sl('a', 4, 2, 0, 'y', 1, 6)], [slide('a', 1), slide('a', 1)]),
    make('g1', 'garden', 'Sunlit Rail', '日光轨道', [src(0, 4, 1, 2)], [r('rx', 6, 0, 2)], [sl('a', 3, 4, 0, 'x', 2, 7)], [slide('a', 1), slide('a', 1), slide('a', 1)]),
    make('g2', 'garden', 'Spectrum Bloom', '光谱绽放', [src(0, 4, 1, 7)], [r('red', 4, 0, 1), r('green', 9, 4, 2), r('blue', 4, 8, 4)], [pr('p', 4, 4, 1)], [rot('p')]),
    make('g3', 'garden', 'Prismatic Branch', '棱镜枝条', [src(0, 4, 1, 7)], [r('red', 9, 1, 1), r('green', 9, 4, 2), r('blue', 4, 8, 4)], [pr('p', 4, 4, 1), m('a', 4, 1, 1)], [rot('p'), rot('a')]),
    make('g4', 'garden', 'Living Gate', '感光之门', [src(0, 4, 1, 7)], [r('green', 9, 4, 2), r('blue', 4, 8, 4)], [pr('p', 4, 4, 1), g('gate', 7, 4, 's')], [rot('p')], [r('s', 4, 1, 1)]),
    make('a1', 'aurora', 'Remote Switch', '遥控光闸', [src(0, 2, 1, 1), src(0, 5, 1, 2)], [r('rx', 9, 5, 2)], [sl('a', 3, 3, 0, 'y', 1, 4), g('gate', 6, 5, 's')], [slide('a', -1)], [r('s', 3, 0, 1)]),
    make('a2', 'aurora', 'Twin Signal', '双闸联动', [src(0, 4, 1, 7)], [r('green', 9, 4, 2), r('blue', 9, 7, 4)], [pr('p', 4, 4, 1), m('b', 4, 7, 0), g('gate', 7, 4, 's1'), g('gate2', 7, 7, 's2')], [rot('p'), rot('b')], [r('s1', 4, 1, 1), r('s2', 6, 7, 4)]),
    make('a3', 'aurora', 'Crossing Rails', '交叉轨道', [src(0, 6, 1, 7)], [r('red', 0, 2, 1), r('green', 5, 0, 2), r('blue', 9, 2, 4)], [sl('a', 3, 6, 0, 'x', 2, 5), pr('p', 5, 2, 1)], [slide('a', 1), slide('a', 1), rot('p')]),
    make('a4', 'aurora', 'The Last Lumen', '最后一道光', [src(0, 4, 1, 7)], [r('red', 9, 1, 1), r('green', 9, 4, 2), r('blue', 9, 7, 4)], [pr('p', 4, 4, 1), sl('a', 4, 2, 1, 'y', 1, 3), sl('b', 4, 6, 0, 'y', 6, 7), g('g1', 7, 4, 's1'), g('g2', 7, 7, 's2')], [rot('p'), slide('a', -1), rot('a'), slide('b', 1), rot('b')], [r('s1', 6, 1, 1), r('s2', 6, 7, 4)]),
    make('ox1', 'obsidian', 'Serpent Circuit', '蛇形长路', [src(0, 7, 1, 1)], [r('rx', 6, 6, 1)], [sl('a', 5, 7, 1, 'x', 2, 5), sl('b', 2, 4, 1, 'y', 2, 4), m('c', 7, 2, 0), m('d', 7, 6, 1)], [slide('a', -1), slide('a', -1), slide('a', -1), rot('a'), slide('b', -1), slide('b', -1), rot('b'), rot('c'), rot('d')]),
    make('ox2', 'obsidian', 'Twin Rails', '双轨守光', [src(0, 2, 1, 1), src(0, 6, 1, 4)], [r('r', 6, 0, 1), r('b', 7, 8, 4)], [sl('a', 2, 2, 1, 'x', 2, 6), sl('b', 3, 6, 0, 'x', 3, 7)], [slide('a', 1), slide('a', 1), slide('a', 1), slide('a', 1), rot('a'), slide('b', 1), slide('b', 1), slide('b', 1), slide('b', 1), rot('b')]),
    make('gx1', 'garden', 'Garden of Three Rays', '三光之庭', [src(0, 4, 1, 7)], [r('r', 9, 1, 1), r('g', 9, 4, 2), r('b', 9, 7, 4)], [pr('p', 4, 4, 1), sl('a', 4, 3, 1, 'y', 1, 3), sl('b', 4, 5, 0, 'y', 5, 7), g('gate', 7, 4, 's')], [rot('p'), slide('a', -1), slide('a', -1), rot('a'), slide('b', 1), slide('b', 1), rot('b')], [r('s', 6, 1, 1)]),
    make('gx2', 'garden', 'Cascading Spectrum', '级联光谱', [src(0, 4, 1, 7)], [r('r', 9, 1, 1), r('g', 9, 4, 2), r('b', 8, 2, 4)], [pr('p', 4, 4, 1), sl('a', 4, 3, 1, 'y', 1, 3), sl('b', 4, 5, 0, 'y', 5, 7), sl('c', 6, 7, 1, 'x', 6, 8)], [rot('p'), slide('a', -1), slide('a', -1), rot('a'), slide('b', 1), slide('b', 1), rot('b'), slide('c', 1), slide('c', 1), rot('c')]),
    make('ax1', 'aurora', 'Relay of Gates', '双重光闸', [src(0, 2, 1, 1), src(0, 5, 1, 2), src(0, 7, 1, 4)], [r('b', 9, 7, 4)], [sl('a', 2, 2, 1, 'x', 2, 4), sl('b', 3, 5, 1, 'x', 3, 7), g('first', 2, 5, 's1'), g('second', 3, 7, 's2')], [slide('a', 1), slide('a', 1), rot('a'), slide('b', 1), slide('b', 1), slide('b', 1), slide('b', 1), rot('b')], [r('s1', 4, 0, 1), r('s2', 7, 3, 2)]),
    make('ax2', 'aurora', 'Cathedral of Light', '光之圣殿', [src(4, 0, 2, 7)], [r('r', 7, 0, 1), r('b', 1, 0, 4), r('g', 4, 8, 2)], [pr('p', 4, 3, 1), sl('a', 5, 3, 1, 'x', 5, 7), sl('b', 3, 3, 0, 'x', 1, 3), g('g1', 4, 5, 's1'), g('g2', 4, 6, 's2')], [rot('p'), slide('a', 1), slide('a', 1), rot('a'), slide('b', -1), slide('b', -1), rot('b')], [r('s1', 7, 1, 1), r('s2', 1, 1, 4)]),
];
