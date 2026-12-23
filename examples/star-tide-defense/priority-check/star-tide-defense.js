"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.StarTideDefense = exports.TideGrid = void 0;
// Fixed-tick gameplay recipe for the W4 survivor benchmark, independent of renderer.
const star_tide_content_1 = require("./star-tide-content");
const copy = (v) => JSON.parse(JSON.stringify(v));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist2 = (ax, ay, bx, by) => (ax - bx) ** 2 + (ay - by) ** 2;
const dir = (x, y) => { const d = Math.hypot(x, y); return d > 0 ? [x / d, y / d] : [0, 0]; };
const CELL = 96;
const key = (x, y) => Math.floor(x / CELL) + ',' + Math.floor(y / CELL);
class TideGrid {
    constructor() {
        this.cells = new Map();
    }
    rebuild(enemies) {
        this.cells.clear();
        for (const e of enemies)
            if (e.active) {
                const k = key(e.x, e.y);
                const c = this.cells.get(k);
                if (c)
                    c.push(e);
                else
                    this.cells.set(k, [e]);
            }
    }
    query(x, y, r) {
        const out = [];
        for (let j = Math.floor((y - r) / CELL); j <= Math.floor((y + r) / CELL); j++)
            for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++) {
                const c = this.cells.get(i + ',' + j);
                if (c)
                    for (const e of c)
                        if (e.active && dist2(e.x, e.y, x, y) <= r * r)
                            out.push(e);
            }
        return out.sort((a, b) => dist2(a.x, a.y, x, y) - dist2(b.x, b.y, x, y) || a.serial - b.serial);
    }
}
exports.TideGrid = TideGrid;
function slot(pool, cap, value) {
    const i = pool.findIndex(e => !e.active);
    if (i !== -1) {
        Object.assign(pool[i], value);
        return pool[i];
    }
    if (pool.length >= cap)
        return null;
    pool.push(value);
    return value;
}
function tideChecksum(s) { let hash = 2166136261; const json = JSON.stringify(s); for (let i = 0; i < json.length; i++) {
    hash ^= json.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
} return (hash >>> 0).toString(16).padStart(8, '0'); }
function expect(c, msg) { if (!c)
    throw new Error('Star tide: ' + msg); }
class StarTideDefense {
    constructor(seed, roleId, mapId) {
        this.grid = new TideGrid();
        expect(Number.isInteger(seed) && seed > 0 && seed <= 0xffffffff, 'seed');
        const role = star_tide_content_1.TIDE_ROLES.find(r => r.id === roleId), map = star_tide_content_1.TIDE_MAPS.find(m => m.id === mapId);
        expect(role && map, 'unknown role or map');
        this.role = role;
        this.map = map;
        this.s = { seed, role: roleId, map: mapId, phase: 'playing', tick: 0, rng: seed >>> 0, player: { x: 0, y: 0, hp: role.hp, maxHp: role.hp, level: 1, xp: 0, nextXp: 18, invulnerable: 0, dashCooldown: 0, dashTicks: 0 }, weapons: [{ id: role.weapon, level: 1, next: 0 }], passives: {}, enemies: [], shots: [], drops: [], sparks: [], kills: 0, spawnedBosses: [], defeatedBosses: [], choices: [], serial: 0, nextSpawn: 1, nextRepair: star_tide_content_1.STAR_TIDE_HZ };
    }
    snapshot() { return copy(this.s); }
    /** Content version is pinned; format rejects corrupt and incompatible snapshots. */
    save() {
        const state = this.snapshot();
        return { version: 1, state, checksum: tideChecksum(state) };
    }
    static restore(input) {
        expect(input !== null && typeof input === 'object', 'save envelope');
        const v = input;
        expect(v.version === 1 && typeof v.checksum === 'string' && v.state !== null && typeof v.state === 'object', 'save version');
        const s = v.state;
        expect(tideChecksum(s) === v.checksum, 'save checksum');
        const result = new StarTideDefense(s.seed, s.role, s.map);
        const finite = (x) => typeof x === 'number' && Number.isFinite(x);
        const nonneg = (x) => finite(x) && x >= 0;
        const validArray = (a, max) => Array.isArray(a) && a.length <= max;
        expect(['playing', 'upgrade', 'victory', 'defeat'].includes(s.phase) && Number.isSafeInteger(s.tick) && s.tick >= 0 && s.tick <= star_tide_content_1.STAR_TIDE_DURATION * 4, 'save phase/time');
        expect(Number.isInteger(s.rng) && s.rng > 0 && s.rng <= 0xffffffff, 'save RNG');
        expect(s.player && finite(s.player.x) && finite(s.player.y) && Math.abs(s.player.x) <= result.map.halfWidth && Math.abs(s.player.y) <= result.map.halfHeight && nonneg(s.player.hp) && nonneg(s.player.maxHp) && s.player.maxHp > 0 && s.player.hp <= s.player.maxHp && Number.isInteger(s.player.level) && s.player.level > 0 && nonneg(s.player.xp) && nonneg(s.player.nextXp) && s.player.nextXp > 0 && nonneg(s.player.invulnerable) && nonneg(s.player.dashCooldown) && nonneg(s.player.dashTicks), 'save player');
        expect(validArray(s.weapons, 6) && s.weapons.length > 0 && new Set(s.weapons.map(w => w.id)).size === s.weapons.length && s.weapons.every(w => star_tide_content_1.TIDE_WEAPONS.some(d => d.id === w.id) && Number.isInteger(w.level) && w.level >= 1 && w.level <= 5 && nonneg(w.next)), 'save weapons');
        expect(s.passives && typeof s.passives === 'object' && Object.entries(s.passives).every(([k, l]) => star_tide_content_1.TIDE_PASSIVES.some(p => p.id === k && Number.isInteger(l) && l >= 1 && l <= p.max)), 'save passives');
        const ids = new Set(star_tide_content_1.TIDE_BOSSES.map(b => b.id));
        expect(validArray(s.spawnedBosses, 3) && new Set(s.spawnedBosses).size === s.spawnedBosses.length && s.spawnedBosses.every(x => ids.has(x)) && validArray(s.defeatedBosses, 3) && new Set(s.defeatedBosses).size === s.defeatedBosses.length && s.defeatedBosses.every(x => s.spawnedBosses.includes(x)), 'save bosses');
        expect(validArray(s.enemies, 650) && s.enemies.every(e => typeof e.active === 'boolean' && typeof e.boss === 'boolean' && Number.isInteger(e.serial) && e.serial > 0 && Number.isInteger(e.kind) && e.kind >= 0 && e.kind < (e.boss ? 3 : 10) && finite(e.x) && finite(e.y) && finite(e.hp) && nonneg(e.maxHp) && e.maxHp > 0 && nonneg(e.slow) && finite(e.phase) && (!e.active || e.hp > 0)), 'save enemies');
        expect(validArray(s.shots, 500) && s.shots.every(q => typeof q.active === 'boolean' && [q.x, q.y, q.vx, q.vy, q.ttl, q.age, q.damage, q.pierce, q.radius].every(finite) && star_tide_content_1.TIDE_WEAPONS.some(w => w.mode === q.mode) && validArray(q.hit, 32) && q.hit.every(Number.isInteger)), 'save shots');
        expect(validArray(s.drops, 1000) && s.drops.every(q => typeof q.active === 'boolean' && finite(q.x) && finite(q.y) && nonneg(q.xp)), 'save drops');
        expect(validArray(s.sparks, 1300) && s.sparks.every(q => typeof q.active === 'boolean' && [q.x, q.y, q.vx, q.vy, q.ttl].every(finite) && Number.isInteger(q.kind) && q.kind >= 0 && q.kind <= 4), 'save sparks');
        expect(validArray(s.choices, 3) && s.choices.every(c => Number.isInteger(c.level) && c.level >= 1 && (c.kind === 'weapon' ? star_tide_content_1.TIDE_WEAPONS.some(w => w.id === c.id && c.level <= 5) : c.kind === 'passive' && star_tide_content_1.TIDE_PASSIVES.some(p => p.id === c.id && c.level <= p.max))), 'save choices');
        expect((s.phase === 'upgrade') === (s.choices.length > 0) && Number.isInteger(s.kills) && s.kills >= 0 && Number.isInteger(s.serial) && s.serial >= 0 && nonneg(s.nextSpawn) && nonneg(s.nextRepair), 'save counters');
        expect(s.phase !== 'victory' || s.tick >= star_tide_content_1.STAR_TIDE_DURATION && s.defeatedBosses.length === 3, 'save victory');
        expect(s.phase !== 'defeat' || s.player.hp === 0, 'save defeat');
        result.s = copy(s);
        return result;
    }
    random() { let x = this.s.rng; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; this.s.rng = x >>> 0; return this.s.rng / 4294967296; }
    lv(id) { return this.s.passives[id] || 0; }
    def(e) { return (e.boss ? star_tide_content_1.TIDE_BOSSES : star_tide_content_1.TIDE_ENEMIES)[e.kind]; }
    enemy(kind, boss = false) {
        const s = this.s, p = s.player, d = (boss ? star_tide_content_1.TIDE_BOSSES : star_tide_content_1.TIDE_ENEMIES)[kind];
        if (!boss && s.enemies.filter(e => e.active).length >= 647)
            return false; // reserve boss capacity
        const angle = this.random() * Math.PI * 2, r = this.map.spawnRadius;
        const x = clamp(p.x + Math.cos(angle) * r, -this.map.halfWidth, this.map.halfWidth), y = clamp(p.y + Math.sin(angle) * r, -this.map.halfHeight, this.map.halfHeight);
        const hp = Math.round(d.hp * (boss ? 1 : 1 + s.tick / star_tide_content_1.STAR_TIDE_DURATION * .65));
        return !!slot(s.enemies, 650, { active: true, serial: ++s.serial, kind, boss, x, y, hp, maxHp: hp, slow: 0, phase: this.random() * Math.PI * 2 });
    }
    burst(x, y, kind, count) {
        for (let i = 0; i < count; i++) {
            const a = this.random() * Math.PI * 2, v = 1 + this.random() * 4;
            slot(this.s.sparks, 1300, { active: true, x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, ttl: 12 + Math.floor(this.random() * 18), kind });
        }
    }
    hit(e, damage, slow = false) {
        if (!e.active)
            return;
        e.hp -= Math.max(1, Math.round(damage));
        if (slow)
            e.slow = Math.max(e.slow, star_tide_content_1.STAR_TIDE_HZ * 2);
        if (e.hp > 0) {
            this.burst(e.x, e.y, 0, 2);
            return;
        }
        e.active = false;
        this.s.kills++;
        const d = this.def(e);
        if (e.boss)
            this.s.defeatedBosses.push(d.id);
        const drop = slot(this.s.drops, 1000, { active: true, x: e.x, y: e.y, xp: d.xp });
        if (!drop) {
            this.s.player.xp += d.xp;
        }
        this.burst(e.x, e.y, 1, e.boss ? 24 : 5);
    }
    fire(w, level) {
        const p = this.s.player, range = w.range * (1 + this.lv('area') * .12), damage = w.damage * (1 + this.lv('damage') * .15) * (1 + (level - 1) * .32), count = w.count + this.lv('projectile');
        const targets = this.grid.query(p.x, p.y, range), first = targets.find(e => e.boss) || targets[0]; // priority boss in range while AoE still hits crowd
        if (!first && w.mode !== 'orbit' && w.mode !== 'trap')
            return;
        const [dx, dy] = first ? dir(first.x - p.x, first.y - p.y) : [1, 0], a = Math.atan2(dy, dx);
        if (w.mode === 'ring' || w.mode === 'pulse') {
            for (const e of targets) {
                this.hit(e, damage);
                if (w.mode === 'pulse')
                    e.slow = star_tide_content_1.STAR_TIDE_HZ;
            }
            this.burst(p.x, p.y, 2, 12);
            return;
        }
        if (w.mode === 'chain') {
            let x = p.x, y = p.y;
            const hit = new Set();
            for (let i = 0; i < count; i++) {
                const e = this.grid.query(x, y, i ? Math.min(range, 170) : range).find(q => !hit.has(q.serial));
                if (!e)
                    break;
                hit.add(e.serial);
                x = e.x;
                y = e.y;
                this.hit(e, damage * (1 - i * .10));
            }
            return;
        }
        if (w.mode === 'beam') {
            for (const e of targets) {
                const ex = e.x - p.x, ey = e.y - p.y;
                if (ex * dx + ey * dy >= 0 && Math.abs(ex * dy - ey * dx) < this.def(e).radius + 18)
                    this.hit(e, damage);
            }
            return;
        }
        if (w.mode === 'orbit') {
            for (let i = 0; i < count; i++) {
                const b = this.s.tick * .045 + i * Math.PI * 2 / count, x = p.x + Math.cos(b) * range, y = p.y + Math.sin(b) * range;
                for (const e of this.grid.query(x, y, 40))
                    this.hit(e, damage);
                this.burst(x, y, 3, 1);
            }
            return;
        }
        for (let i = 0; i < count; i++) {
            const spread = w.mode === 'spread' || w.mode === 'burst' ? ((i - (count - 1) / 2) * .22) : i * .03;
            const angle = a + spread, trap = w.mode === 'trap';
            const ttl = trap ? 160 : Math.max(5, Math.ceil(range / Math.max(1, w.speed)) * (w.mode === 'return' ? 2 : 1));
            slot(this.s.shots, 500, { active: true, x: p.x, y: p.y, vx: trap ? 0 : Math.cos(angle) * w.speed, vy: trap ? 0 : Math.sin(angle) * w.speed, ttl, age: 0, damage, pierce: (w.mode === 'pierce' || w.mode === 'return' ? 3 : 1) + this.lv('pierce'), radius: trap ? range : 12, mode: w.mode, hit: [] });
        }
    }
    offers() {
        const s = this.s, p = s.player;
        if (p.xp < p.nextXp)
            return;
        const options = [];
        for (const w of star_tide_content_1.TIDE_WEAPONS) {
            const l = s.weapons.find(v => v.id === w.id)?.level || 0;
            if (l < 5 && (l > 0 || s.weapons.length < 6))
                options.push({ kind: 'weapon', id: w.id, level: l + 1 });
        }
        for (const a of star_tide_content_1.TIDE_PASSIVES) {
            const l = this.lv(a.id);
            if (l < a.max)
                options.push({ kind: 'passive', id: a.id, level: l + 1 });
        }
        if (!options.length) {
            p.xp = 0;
            return;
        }
        p.xp -= p.nextXp;
        p.level++;
        p.nextXp = Math.round(16 + p.level * 8 + p.level * p.level * .45);
        s.choices = [];
        while (options.length && s.choices.length < 3)
            s.choices.push(options.splice(Math.floor(this.random() * options.length), 1)[0]);
        s.phase = 'upgrade';
    }
    choose(index) {
        const s = this.s;
        expect(s.phase === 'upgrade' && Number.isInteger(index) && index >= 0 && index < s.choices.length, 'invalid choice');
        const c = s.choices[index];
        if (c.kind === 'weapon') {
            const old = s.weapons.find(w => w.id === c.id);
            if (old)
                old.level = c.level;
            else
                s.weapons.push({ id: c.id, level: c.level, next: s.tick });
        }
        else {
            const id = c.id;
            s.passives[id] = c.level;
            if (id === 'maxHp') {
                s.player.maxHp += 12;
                s.player.hp += 12;
            }
        }
        s.choices = [];
        s.phase = 'playing';
        this.offers();
    }
    step(input) {
        expect(Number.isFinite(input.x) && Number.isFinite(input.y) && Math.abs(input.x) <= 1 && Math.abs(input.y) <= 1, 'invalid input');
        const s = this.s, p = s.player;
        if (s.phase !== 'playing')
            return;
        s.tick++;
        const [dx, dy] = Math.hypot(input.x, input.y) > 1 ? dir(input.x, input.y) : [input.x, input.y];
        if (p.dashCooldown > 0)
            p.dashCooldown--;
        if (p.dashTicks > 0)
            p.dashTicks--;
        if (input.dash && p.dashCooldown === 0) {
            p.dashTicks = 10;
            p.dashCooldown = Math.max(20, Math.round(120 * (1 - this.lv('dash') * .1)));
        }
        const speed = this.role.speed * (1 + this.lv('speed') * .1) * (p.dashTicks ? 2.2 : 1);
        p.x = clamp(p.x + dx * speed, -this.map.halfWidth, this.map.halfWidth);
        p.y = clamp(p.y + dy * speed, -this.map.halfHeight, this.map.halfHeight);
        if (p.invulnerable > 0)
            p.invulnerable--;
        if (s.tick >= s.nextRepair) {
            p.hp = Math.min(p.maxHp, p.hp + this.lv('regen'));
            s.nextRepair += star_tide_content_1.STAR_TIDE_HZ;
        }
        const minute = s.tick / (star_tide_content_1.STAR_TIDE_HZ * 60);
        for (let i = 0; i < star_tide_content_1.TIDE_BOSSES.length; i++) {
            const b = star_tide_content_1.TIDE_BOSSES[i];
            if (minute >= b.startMinute && !s.spawnedBosses.includes(b.id) && this.enemy(i, true))
                s.spawnedBosses.push(b.id);
        }
        if (s.tick >= s.nextSpawn && minute < 20) {
            const available = star_tide_content_1.TIDE_ENEMIES.filter(e => e.startMinute <= minute);
            const n = 1 + Math.floor(minute / 5);
            for (let i = 0; i < n; i++)
                this.enemy(Math.floor(this.random() * available.length));
            s.nextSpawn = s.tick + Math.max(5, Math.round((33 - minute * .95) / this.map.pace));
        }
        for (const e of s.enemies)
            if (e.active) {
                const d = this.def(e);
                let [x, y] = dir(p.x - e.x, p.y - e.y);
                if (d.motion === 'zigzag' || d.motion === 'orbit') {
                    const z = d.motion === 'orbit' ? .65 : Math.sin(s.tick * .09 + e.phase) * .72;
                    [x, y] = dir(x - y * z, y + x * z);
                }
                const speed = d.speed * (e.slow > 0 ? .44 : 1) * (d.motion === 'rush' && Math.floor((s.tick + e.serial) / 45) % 3 === 0 ? 1.8 : 1);
                if (e.slow > 0)
                    e.slow--;
                e.x = clamp(e.x + x * speed, -this.map.halfWidth, this.map.halfWidth);
                e.y = clamp(e.y + y * speed, -this.map.halfHeight, this.map.halfHeight);
                if (!p.invulnerable && !p.dashTicks && dist2(e.x, e.y, p.x, p.y) < (d.radius + 14) ** 2) {
                    p.hp = Math.max(0, p.hp - Math.max(1, d.damage - this.role.armor - this.lv('armor')));
                    p.invulnerable = 30;
                    this.burst(p.x, p.y, 4, 6);
                }
            }
        if (p.hp <= 0) {
            s.phase = 'defeat';
            return;
        }
        this.grid.rebuild(s.enemies);
        for (const a of s.weapons) {
            if (a.next > s.tick)
                continue;
            const w = star_tide_content_1.TIDE_WEAPONS.find(q => q.id === a.id);
            this.fire(w, a.level);
            a.next = s.tick + Math.max(6, Math.round(w.interval * (1 - this.lv('cooldown') * .09) / (1 + (a.level - 1) * .07)));
        }
        for (const q of s.shots)
            if (q.active) {
                q.age++;
                q.ttl--;
                if (q.mode === 'return' && q.age > Math.ceil((q.ttl + q.age) / 2)) {
                    const [x, y] = dir(p.x - q.x, p.y - q.y);
                    q.vx = x * 11;
                    q.vy = y * 11;
                }
                q.x += q.vx;
                q.y += q.vy;
                const targets = this.grid.query(q.x, q.y, q.radius + 45).filter(e => !q.hit.includes(e.serial) && dist2(e.x, e.y, q.x, q.y) <= (q.radius + this.def(e).radius) ** 2);
                if (q.mode === 'trap') {
                    if (targets.length && q.age > 12) {
                        for (const e of targets)
                            this.hit(e, q.damage);
                        this.burst(q.x, q.y, 2, 10);
                        q.active = false;
                    }
                }
                else
                    for (const e of targets) {
                        this.hit(e, q.damage, q.mode === 'slow');
                        q.hit.push(e.serial);
                        if (--q.pierce <= 0) {
                            q.active = false;
                            break;
                        }
                    }
                if (q.ttl <= 0 || Math.abs(q.x) > this.map.halfWidth + 160 || Math.abs(q.y) > this.map.halfHeight + 160)
                    q.active = false;
            }
        const magnet = 65 + this.lv('magnet') * 25;
        for (const d of s.drops)
            if (d.active) {
                const r2 = dist2(d.x, d.y, p.x, p.y);
                if (r2 < 24 * 24) {
                    p.xp += Math.ceil(d.xp * (1 + this.lv('xp') * .12));
                    d.active = false;
                }
                else if (r2 < magnet * magnet) {
                    const [x, y] = dir(p.x - d.x, p.y - d.y);
                    d.x += x * 8;
                    d.y += y * 8;
                }
            }
        for (const a of s.sparks)
            if (a.active) {
                a.x += a.vx;
                a.y += a.vy;
                a.vx *= .95;
                a.vy *= .95;
                if (--a.ttl <= 0)
                    a.active = false;
            }
        if (s.tick >= star_tide_content_1.STAR_TIDE_DURATION && s.defeatedBosses.length === star_tide_content_1.TIDE_BOSSES.length) {
            s.phase = 'victory';
            return;
        }
        this.offers();
    }
}
exports.StarTideDefense = StarTideDefense;
