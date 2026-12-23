// Engine-independent, bounded 2D grid navigation for common-goal crowds.
// Four-connected cells and swept circle clearance make thin walls fail closed.
export interface NavPoint {
    x: number;
    y: number;
}
export interface NavRect {
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
}
export interface NavAgent extends NavPoint {
    id: number;
}
export type NavStatus = 'moving' | 'waiting' | 'unreachable' | 'arrived';
export interface NavMove {
    id: number;
    from: NavPoint;
    to: NavPoint;
    status: NavStatus;
}
export interface NavConfig {
    width: number;
    height: number;
    cellSize: number;
    radius: number;
}
export interface NavTick {
    tick: number;
    revision: number;
    moving: number;
    waiting: number;
    unreachable: number;
    arrived: number;
    neighborChecks: number;
    moves: NavMove[];
}
const EPS = 1e-8;
const finite = (x: number) => Number.isFinite(x);
const sq = (x: number) => x * x;
const dist2 = (a: NavPoint, b: NavPoint) => sq(a.x - b.x) + sq(a.y - b.y);
const clonePoint = (p: NavPoint): NavPoint => ({ x: p.x, y: p.y });
const fail = (message: string): never => {
    throw new Error('Crowd navigation: ' + message);
};
// Conservative Minkowski AABB (rounded rectangle corners are deliberately treated as blocked).
function intersectsExpanded(a: NavPoint, b: NavPoint, o: NavRect, r: number): boolean {
    const minX = o.x - r,
        maxX = o.x + o.width + r,
        minY = o.y - r,
        maxY = o.y + o.height + r;
    if (
        Math.max(a.x, b.x) < minX ||
        Math.min(a.x, b.x) > maxX ||
        Math.max(a.y, b.y) < minY ||
        Math.min(a.y, b.y) > maxY
    )
        return false;
    const dx = b.x - a.x,
        dy = b.y - a.y;
    let lo = 0,
        hi = 1;
    if (Math.abs(dx) < EPS) {
        if (a.x < minX || a.x > maxX) return false;
    } else {
        const t0 = (minX - a.x) / dx,
            t1 = (maxX - a.x) / dx;
        lo = Math.max(lo, Math.min(t0, t1));
        hi = Math.min(hi, Math.max(t0, t1));
        if (lo > hi) return false;
    }
    if (Math.abs(dy) < EPS) {
        if (a.y < minY || a.y > maxY) return false;
    } else {
        const t0 = (minY - a.y) / dy,
            t1 = (maxY - a.y) / dy;
        lo = Math.max(lo, Math.min(t0, t1));
        hi = Math.min(hi, Math.max(t0, t1));
        if (lo > hi) return false;
    }
    return true;
}
class Occupancy {
    private cells = new Map<number, Set<NavAgent>>();
    constructor(
        private size: number,
        private cols: number,
    ) {}
    private key(p: NavPoint) {
        return Math.floor(p.y / this.size) * this.cols + Math.floor(p.x / this.size);
    }
    add(a: NavAgent) {
        const k = this.key(a);
        let s = this.cells.get(k);
        if (!s) {
            s = new Set();
            this.cells.set(k, s);
        }
        s.add(a);
    }
    move(a: NavAgent, to: NavPoint) {
        const old = this.key(a),
            next = this.key(to);
        if (old !== next) {
            const s = this.cells.get(old);
            s?.delete(a);
            if (s?.size === 0) this.cells.delete(old);
        }
        a.x = to.x;
        a.y = to.y;
        if (old !== next) this.add(a);
    }
    /** Signed number of actual peer tests: negative = blocked, positive/zero = clear. */
    sweep(a: NavAgent, b: NavPoint, range: number): number {
        let checks = 0;
        const dx = b.x - a.x,
            dy = b.y - a.y,
            d = dx * dx + dy * dy,
            threshold = range * range - EPS;
        const x0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - range) / this.size));
        const x1 = Math.min(this.cols - 1, Math.floor((Math.max(a.x, b.x) + range) / this.size));
        const y0 = Math.floor((Math.min(a.y, b.y) - range) / this.size),
            y1 = Math.floor((Math.max(a.y, b.y) + range) / this.size);
        for (let y = y0; y <= y1; y++)
            for (let x = x0; x <= x1; x++) {
                const peers = this.cells.get(y * this.cols + x);
                if (!peers) continue;
                for (const p of peers)
                    if (p !== a) {
                        checks++;
                        const t = d === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / d));
                        if (sq(p.x - a.x - t * dx) + sq(p.y - a.y - t * dy) < threshold) return -checks;
                    }
            }
        return checks;
    }
}
// Deterministic min-heap: f, then h, then cell index.
class OpenHeap {
    private a: { cell: number; f: number; h: number; g: number }[] = [];
    get length() {
        return this.a.length;
    }
    private less(i: number, j: number) {
        const a = this.a[i],
            b = this.a[j];
        return a.f < b.f || (a.f === b.f && (a.h < b.h || (a.h === b.h && a.cell < b.cell)));
    }
    push(v: { cell: number; f: number; h: number; g: number }) {
        let i = this.a.push(v) - 1;
        while (i > 0) {
            const p = (i - 1) >> 1;
            if (!this.less(i, p)) break;
            [this.a[i], this.a[p]] = [this.a[p], this.a[i]];
            i = p;
        }
    }
    pop() {
        const first = this.a[0],
            last = this.a.pop()!;
        if (this.a.length) {
            this.a[0] = last;
            let i = 0;
            while (true) {
                let j = i * 2 + 1;
                if (j >= this.a.length) break;
                if (j + 1 < this.a.length && this.less(j + 1, j)) j++;
                if (!this.less(j, i)) break;
                [this.a[i], this.a[j]] = [this.a[j], this.a[i]];
                i = j;
            }
        }
        return first;
    }
}
type Graph = { walk: Uint8Array; edges: number[][] };
export class CrowdNavigation {
    readonly config: Readonly<NavConfig>;
    private cols: number;
    private rows: number;
    private centers: NavPoint[];
    private occupancy: Occupancy;
    private agents: NavAgent[];
    private obstacles: NavRect[] = [];
    private goal: NavPoint;
    private graph: Graph;
    private field: Int32Array;
    private goalCell = -1;
    private tick = 0;
    private revision = 0;
    private states = new Map<number, NavStatus>();
    constructor(config: NavConfig, agents: NavAgent[], obstacles: NavRect[], goal: NavPoint) {
        const { width, height, cellSize, radius } = config;
        if (
            ![width, height, cellSize, radius].every(finite) ||
            radius <= 0 ||
            cellSize < radius * 2 ||
            width < cellSize ||
            height < cellSize ||
            !Number.isInteger(width / cellSize) ||
            !Number.isInteger(height / cellSize) ||
            ((width / cellSize) * height) / cellSize > 8192
        )
            fail('invalid grid');
        this.config = Object.freeze({ ...config });
        this.cols = width / cellSize;
        this.rows = height / cellSize;
        this.centers = Array.from({ length: this.rows * this.cols }, (_, i) => ({
            x: ((i % this.cols) + 0.5) * cellSize,
            y: (Math.floor(i / this.cols) + 0.5) * cellSize,
        }));
        if (
            !Array.isArray(agents) ||
            agents.length > 1000 ||
            new Set(agents.map((a) => a.id)).size !== agents.length ||
            agents.some((a) => !Number.isSafeInteger(a.id) || !this.inside(a))
        )
            fail('invalid agents');
        this.agents = agents.map((a) => ({ ...a })).sort((a, b) => a.id - b.id);
        const next = this.checkedObstacles(obstacles);
        const occ = this.newOccupancy();
        for (const a of this.agents) {
            if (!this.clear(a, a, next) || occ.sweep(a, a, 2 * radius) < 0) fail('overlapping initial agent');
            occ.add(a);
        }
        this.occupancy = occ;
        this.obstacles = next;
        if (!this.inside(goal)) fail('invalid goal');
        this.goal = clonePoint(goal);
        this.graph = this.buildGraph(next);
        this.field = this.buildField(this.graph, this.goal, next);
    }
    private inside(p: NavPoint) {
        const { width, height, radius: r } = this.config;
        return !!p && finite(p.x) && finite(p.y) && p.x >= r && p.x <= width - r && p.y >= r && p.y <= height - r;
    }
    private clear(a: NavPoint, b: NavPoint, obstacles = this.obstacles) {
        return (
            this.inside(a) && this.inside(b) && !obstacles.some((o) => intersectsExpanded(a, b, o, this.config.radius))
        );
    }
    private checkedObstacles(input: NavRect[]): NavRect[] {
        if (
            !Array.isArray(input) ||
            input.length > 64 ||
            new Set(input.map((o) => o.id)).size !== input.length ||
            input.some(
                (o) =>
                    typeof o.id !== 'string' ||
                    !o.id ||
                    ![o.x, o.y, o.width, o.height].every(finite) ||
                    o.width <= 0 ||
                    o.height <= 0 ||
                    o.x < 0 ||
                    o.y < 0 ||
                    o.x + o.width > this.config.width ||
                    o.y + o.height > this.config.height,
            )
        )
            fail('invalid obstacles');
        return input.map((o) => ({ ...o })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    }
    private center(i: number): NavPoint {
        return this.centers[i];
    }
    private cell(p: NavPoint) {
        return (
            Math.min(this.rows - 1, Math.floor(p.y / this.config.cellSize)) * this.cols +
            Math.min(this.cols - 1, Math.floor(p.x / this.config.cellSize))
        );
    }
    private adjacent(i: number): number[] {
        const x = i % this.cols,
            y = Math.floor(i / this.cols),
            a: number[] = [];
        if (x > 0) a.push(i - 1);
        if (x + 1 < this.cols) a.push(i + 1);
        if (y > 0) a.push(i - this.cols);
        if (y + 1 < this.rows) a.push(i + this.cols);
        return a.sort((x, y) => x - y);
    }
    private buildGraph(obstacles: NavRect[]): Graph {
        const n = this.cols * this.rows,
            walk = new Uint8Array(n),
            edges: number[][] = Array.from({ length: n }, () => []);
        for (let i = 0; i < n; i++) {
            const p = this.center(i);
            walk[i] = Number(this.clear(p, p, obstacles));
        }
        for (let i = 0; i < n; i++)
            if (walk[i])
                for (const j of this.adjacent(i))
                    if (walk[j] && this.clear(this.center(i), this.center(j), obstacles)) edges[i].push(j);
        return { walk, edges };
    }
    private buildField(graph: Graph, goal: NavPoint, obstacles: NavRect[]) {
        const dist = new Int32Array(graph.walk.length);
        dist.fill(-1);
        const c = this.cell(goal);
        this.goalCell = -1;
        if (!graph.walk[c] || !this.clear(this.center(c), goal, obstacles)) return dist;
        const q = new Int32Array(dist.length);
        let h = 0,
            t = 1;
        q[0] = c;
        dist[c] = 0;
        this.goalCell = c;
        while (h < t) {
            const i = q[h++];
            for (const j of graph.edges[i])
                if (dist[j] < 0) {
                    dist[j] = dist[i] + 1;
                    q[t++] = j;
                }
        }
        return dist;
    }
    setObstacles(input: NavRect[]): boolean {
        const next = this.checkedObstacles(input);
        if (this.agents.some((a) => !this.clear(a, a, next))) return false;
        const g = this.buildGraph(next);
        this.obstacles = next;
        this.graph = g;
        this.field = this.buildField(g, this.goal, next);
        this.revision++;
        return true;
    }
    setGoal(goal: NavPoint) {
        if (!this.inside(goal)) fail('invalid goal');
        this.goal = clonePoint(goal);
        this.field = this.buildField(this.graph, this.goal, this.obstacles);
        this.revision++;
    }
    snapshot() {
        return {
            config: { ...this.config },
            tick: this.tick,
            revision: this.revision,
            goal: clonePoint(this.goal),
            obstacles: this.obstacles.map((o) => ({ ...o })),
            agents: this.agents.map((a) => ({ ...a, status: this.states.get(a.id) ?? ('waiting' as NavStatus) })),
        };
    }
    private anchor(p: NavPoint): number {
        const c = this.cell(p),
            x = c % this.cols,
            y = Math.floor(c / this.cols);
        if (this.field[c] >= 0 && this.clear(p, this.center(c))) return c;
        let best = -1,
            score = Infinity;
        for (let yy = Math.max(0, y - 1); yy <= Math.min(this.rows - 1, y + 1); yy++)
            for (let xx = Math.max(0, x - 1); xx <= Math.min(this.cols - 1, x + 1); xx++) {
                const i = yy * this.cols + xx,
                    center = this.center(i);
                if (this.field[i] < 0 || !this.clear(p, center)) continue;
                const v = this.field[i] + Math.sqrt(dist2(p, center)) / this.config.cellSize;
                if (v < score || (v === score && i < best)) {
                    score = v;
                    best = i;
                }
            }
        return best;
    }
    /** A* for individual route planning. Same validated grid edges, no path if unreachable. */
    route(id: number): NavPoint[] {
        const a = this.agents.find((a) => a.id === id);
        if (!a) fail('unknown agent');
        const first = this.anchor(a!),
            dest = this.goalCell;
        if (first < 0 || dest < 0) return [];
        const n = this.field.length,
            g = new Int32Array(n),
            prev = new Int32Array(n);
        g.fill(0x7fffffff);
        prev.fill(-1);
        const h = (i: number) =>
            Math.abs((i % this.cols) - (dest % this.cols)) +
            Math.abs(Math.floor(i / this.cols) - Math.floor(dest / this.cols));
        const heap = new OpenHeap();
        g[first] = 0;
        heap.push({ cell: first, g: 0, h: h(first), f: h(first) });
        while (heap.length) {
            const q = heap.pop();
            if (q.g !== g[q.cell]) continue;
            if (q.cell === dest) {
                const route: number[] = [];
                for (let c = dest; c >= 0; c = prev[c]) route.push(c);
                return [
                    clonePoint(a!),
                    ...route.reverse().map((i) => clonePoint(this.center(i))),
                    clonePoint(this.goal),
                ];
            }
            for (const v of this.graph.edges[q.cell])
                if (q.g + 1 < g[v]) {
                    g[v] = q.g + 1;
                    prev[v] = q.cell;
                    heap.push({ cell: v, g: g[v], h: h(v), f: g[v] + h(v) });
                }
        }
        return [];
    }
    private newOccupancy() {
        const size = this.config.radius * 4;
        return new Occupancy(size, Math.ceil(this.config.width / size) + 1);
    }
    step(maxStep: number): NavTick {
        const r = this.config.radius,
            cell = this.config.cellSize;
        if (!finite(maxStep) || maxStep <= 0 || maxStep > Math.min(r, cell / 2)) fail('step outside bounded sweep');
        this.tick++;
        const occ = this.occupancy;
        const result: NavTick = {
            tick: this.tick,
            revision: this.revision,
            moving: 0,
            waiting: 0,
            unreachable: 0,
            arrived: 0,
            neighborChecks: 0,
            moves: [],
        };
        const count = this.agents.length;
        for (let j = 0; j < count; j++) {
            const a = this.agents[(j + this.tick - 1) % count],
                from = clonePoint(a);
            let status: NavStatus = 'waiting';
            const anchor = this.anchor(a);
            if (anchor < 0) status = 'unreachable';
            else if (dist2(a, this.goal) <= sq(r) && this.clear(a, this.goal)) status = 'arrived';
            else {
                let target = this.center(anchor);
                if (this.clear(a, this.goal)) target = this.goal;
                else {
                    // Move to a decreasing-distance neighbor center when its segment is clear.
                    for (const v of this.graph.edges[anchor]) {
                        if (this.field[v] === this.field[anchor] - 1 && this.clear(a, this.center(v))) {
                            target = this.center(v);
                            break;
                        }
                    }
                }
                const dx = target.x - a.x,
                    dy = target.y - a.y,
                    len = Math.hypot(dx, dy);
                if (len > EPS) {
                    const s = Math.min(maxStep, len),
                        theta = Math.atan2(dy, dx),
                        sign = a.id & 1 ? -1 : 1;
                    const offsets = [
                        0,
                        (sign * Math.PI) / 6,
                        (-sign * Math.PI) / 6,
                        (sign * Math.PI) / 3,
                        (-sign * Math.PI) / 3,
                        (sign * Math.PI) / 2,
                        (-sign * Math.PI) / 2,
                    ];
                    for (const offset of offsets) {
                        const to = { x: a.x + Math.cos(theta + offset) * s, y: a.y + Math.sin(theta + offset) * s };
                        if (!this.clear(a, to)) continue;
                        // Do not step into a disconnected dead end.
                        if (this.anchor(to) < 0) continue;
                        const checks = occ.sweep(a, to, r * 2);
                        result.neighborChecks += Math.abs(checks);
                        if (checks < 0) continue;
                        occ.move(a, to);
                        status = 'moving';
                        break;
                    }
                }
            }
            this.states.set(a.id, status);
            result[status]++;
            result.moves.push({ id: a.id, from, to: clonePoint(a), status });
        }
        return result;
    }
}
