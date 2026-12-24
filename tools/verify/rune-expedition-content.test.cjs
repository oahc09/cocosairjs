const assert = require('node:assert/strict');
const { test, after } = require('node:test');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const build = mkdtempSync(path.join(tmpdir(), 'air-rune-content-'));
after(() => rmSync(build, { recursive: true, force: true }));
execFileSync(
    process.execPath,
    [
        path.join(root, 'node_modules/typescript/bin/tsc'),
        '--strict',
        '--target',
        'es2020',
        '--module',
        'commonjs',
        '--skipLibCheck',
        '--outDir',
        build,
        path.join(root, 'tools/recipes/rune-expedition-content.ts'),
    ],
    { cwd: root, stdio: 'inherit' },
);
const { createCardBattle } = require(path.join(build, 'card-battle.js'));
const { createSeededRandom } = require(path.join(build, 'board-state.js'));
const { getRuneContent, createRuneHero, createRuneEncounter, applyRuneEvent, createRuneMap } = require(
    path.join(build, 'rune-expedition-content.js'),
);
const clone = (v) => JSON.parse(JSON.stringify(v));
const digest = (v) => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex');
const target = (c) => (c.effects.some((e) => e.kind === 'damage' || e.kind === 'poison') ? 'enemy' : 'self');
const hashEffects = (list) => JSON.stringify(list.map((e) => [e.kind, e.amount]));
const rng = createSeededRandom(0x123abcd);
function seed() {
    return rng.snapshot() === 0 ? 1 : (rng.next(), rng.snapshot());
}
function cardAction(battle, instance) {
    return {
        kind: 'play',
        revision: battle.snapshot().revision,
        card: instance,
        target: target(battle.card(instance)),
    };
}
function checkConservation(state, total) {
    assert.deepEqual(
        [...state.hand, ...state.draw, ...state.discard].sort((a, b) => a - b),
        Array.from({ length: total }, (_, i) => i),
    );
}

test('catalog 40 distinct rule sequences and 12+3 enemies, 15 events, bilingual and immutable ownership', () => {
    const { cards, enemies, events } = getRuneContent();
    assert.equal(cards.length, 40);
    assert.equal(new Set(cards.map((c) => c.id)).size, 40);
    assert.equal(new Set(cards.map((c) => c.cost + ':' + hashEffects(c.effects))).size, 40);
    assert.equal(new Set(cards.map((c) => c.name.zh)).size, 40);
    for (const r of ['assault', 'warden', 'alchemist', 'utility'])
        assert.equal(cards.filter((c) => c.role === r).length, 10);
    assert.equal(enemies.filter((e) => !e.boss).length, 12);
    assert.equal(enemies.filter((e) => e.boss).length, 3);
    assert.equal(new Set(enemies.map((e) => JSON.stringify(e.intents))).size, 15);
    assert.equal(events.length, 15);
    assert.equal(new Set(events.map((e) => e.id)).size, 15);
    for (let chapter = 1; chapter <= 3; chapter++) {
        assert.equal(enemies.filter((e) => e.chapter === chapter && !e.boss).length, 4);
        assert.equal(enemies.filter((e) => e.chapter === chapter && e.boss).length, 1);
        assert.equal(events.filter((e) => e.chapter === chapter).length, 5);
    }
    for (const e of events) {
        assert.equal(e.choices.filter((c) => c.effects.length).length, 2);
        assert.notEqual(JSON.stringify(e.choices[0].effects), JSON.stringify(e.choices[1].effects));
    }
    const before = getRuneContent();
    cards[0].effects[0].amount = 999;
    enemies[0].hp = 1;
    events[0].choices[0].effects[0].amount = 999;
    assert.deepEqual(getRuneContent(), before);
});

test('all 40 unique cards execute actual battle transitions, exact ordered amounts and deck conservation', () => {
    const { cards } = getRuneContent();
    let played = 0;
    for (const c of cards) {
        const config = {
            id: 'content-test',
            playerHp: 80,
            playerInitialHp: 30,
            enemyHp: 999,
            energyPerTurn: 10,
            drawPerTurn: 3,
            maxHand: 8,
            cards: cards.map(({ id, cost, effects }) => ({ id, cost, effects })),
            deck: [c.id, ...Array(11).fill('guard')],
            enemyIntents: [[{ kind: 'damage', amount: 1 }]],
        };
        let b;
        for (let attempt = 0; attempt < 200; attempt++) {
            const candidate = createCardBattle(config, seed());
            if (candidate.snapshot().hand.includes(0)) {
                b = candidate;
                break;
            }
        }
        assert.ok(b, c.id);
        const before = b.snapshot();
        const expected = clone(before);
        expected.hand.splice(expected.hand.indexOf(0), 1);
        expected.energy -= c.cost;
        for (const e of c.effects) {
            switch (e.kind) {
                case 'damage': {
                    const blocked = Math.min(expected.enemy.block, e.amount);
                    expected.enemy.block -= blocked;
                    expected.enemy.hp -= e.amount - blocked;
                    break;
                }
                case 'block':
                    expected.player.block = Math.min(999, expected.player.block + e.amount);
                    break;
                case 'heal':
                    expected.player.hp = Math.min(config.playerHp, expected.player.hp + e.amount);
                    break;
                case 'poison':
                    expected.enemy.poison += e.amount;
                    break;
                case 'energy':
                    expected.energy = Math.min(99, expected.energy + e.amount);
                    break;
                case 'draw':
                    for (let j = 0; j < e.amount && expected.hand.length < config.maxHand && expected.draw.length; j++)
                        expected.hand.push(expected.draw.pop());
                    break;
                default:
                    assert.fail('unrecognized effect');
            }
        }
        expected.discard.push(0);
        expected.revision++;
        const after = b.dispatch(cardAction(b, 0));
        assert.deepEqual(after, expected, c.id);
        checkConservation(after, config.deck.length);
        played++;
    }
    assert.equal(played, 40);
    console.log('RUNECARDS_EXECUTED=' + played);
});

test('every distinct enemy intent acts through actual card battle resolution; 12 regular + 3 bosses', () => {
    const { enemies, cards } = getRuneContent();
    let count = 0;
    for (const e of enemies) {
        const config = {
            id: 'intent-test-' + e.id,
            playerHp: 999,
            playerInitialHp: 800,
            enemyHp: e.hp,
            energyPerTurn: 3,
            drawPerTurn: 1,
            maxHand: 4,
            cards: cards.map(({ id, cost, effects }) => ({ id, cost, effects })),
            deck: ['strike'],
            enemyIntents: e.intents,
        };
        const found = new Set();
        for (let attempt = 0; attempt < 200 && found.size < e.intents.length; attempt++) {
            const b = createCardBattle(config, seed()),
                initial = b.snapshot();
            const i = initial.intent;
            if (found.has(i)) continue;
            found.add(i);
            b.dispatch(cardAction(b, 0));
            const expected = clone(b.snapshot());
            expected.enemy.block = 0;
            for (const f of e.intents[i]) {
                if (f.kind === 'damage') expected.player.hp -= f.amount;
                else if (f.kind === 'poison') expected.player.poison += f.amount;
                else if (f.kind === 'block') expected.enemy.block += f.amount;
                else if (f.kind === 'heal') expected.enemy.hp = Math.min(e.hp, expected.enemy.hp + f.amount);
                else assert.fail('unsupported enemy effect');
            }
            if (expected.player.poison) {
                expected.player.hp -= expected.player.poison;
                expected.player.poison--;
            }
            const after = b.dispatch({ kind: 'endTurn', revision: b.snapshot().revision });
            assert.deepEqual(after.player, expected.player, e.id);
            assert.deepEqual(after.enemy, expected.enemy, e.id);
            assert.equal(after.turn, 2);
            checkConservation(after, 1);
            count++;
        }
        assert.equal(found.size, e.intents.length, e.id);
    }
    assert.equal(
        count,
        enemies.reduce((n, e) => n + e.intents.length, 0),
    );
    console.log('RUNE_ENEMY_INTENTS_EXECUTED=' + count);
});

test('all 30 consequential event choices execute atomically, 15 safe leave routes, invalid transactions unchanged', () => {
    const { events, cards } = getRuneContent();
    const hero = { hp: 40, maxHp: 80, gold: 100, deck: cards.map((c) => c.id) };
    let count = 0;
    for (const e of events) {
        for (const c of e.choices) {
            const input = clone(hero),
                oracle = clone(input);
            for (const f of c.effects) {
                if (f.kind === 'hp') oracle.hp = Math.min(oracle.maxHp, oracle.hp + f.amount);
                else if (f.kind === 'maxHp') {
                    oracle.maxHp += f.amount;
                    oracle.hp = Math.min(oracle.hp, oracle.maxHp);
                } else if (f.kind === 'gold') oracle.gold += f.amount;
                else if (f.kind === 'add') oracle.deck.push(f.card);
                else if (f.kind === 'remove') oracle.deck.splice(oracle.deck.indexOf(f.card), 1);
                else assert.fail('invalid event effect');
            }
            assert.deepEqual(applyRuneEvent(input, e.id, c.id), oracle, e.id + '/' + c.id);
            assert.deepEqual(input, hero);
            if (c.effects.length) {
                assert.notDeepEqual(oracle, input);
                count++;
            }
        }
        const constrained = { hp: 1, maxHp: 60, gold: 0, deck: Array(128).fill('strike') };
        assert.deepEqual(applyRuneEvent(constrained, e.id, 'leave'), constrained);
    }
    assert.equal(count, 30);
    console.log('RUNE_EVENT_CHOICES_EXECUTED=' + count + ' safe-leave=15');
    for (const [h, event, choice] of [
        [{ hp: 4, maxHp: 6, gold: 100, deck: ['strike'] }, 'lost-cart', 'scavenge'],
        [{ hp: 4, maxHp: 6, gold: 0, deck: ['strike'] }, 'rune-anvil', 'forge'],
        [{ hp: 4, maxHp: 6, gold: 0, deck: ['strike'] }, 'tattered-scroll', 'purge'],
        [{ hp: 4, maxHp: 6, gold: 0, deck: ['not-real'] }, 'dry-well', 'drink'],
        [hero, 'missing', 'leave'],
        [hero, 'dry-well', 'bogus'],
    ]) {
        const before = clone(h);
        assert.throws(() => applyRuneEvent(h, event, choice), /Rune expedition/);
        assert.deepEqual(h, before);
    }
});

test('100 deterministic connected chapter maps: every complete path traverses all three bosses and all nodes are reachable', () => {
    const { enemies, events } = getRuneContent(),
        enemySeen = new Set(),
        eventSeen = new Set(),
        maps = new Set();
    let minRoutes = Infinity,
        maxRoutes = 0,
        totalNodes = 0;
    for (let i = 1; i <= 100; i++) {
        const s = seed(),
            m = createRuneMap(s);
        assert.deepEqual(m, createRuneMap(s));
        maps.add(digest(m));
        assert.equal(new Set(m.nodes.map((n) => n.id)).size, m.nodes.length);
        const byId = new Map(m.nodes.map((n) => [n.id, n])),
            seen = new Set();
        const memo = new Map();
        function walk(id) {
            if (memo.has(id)) return memo.get(id);
            const n = byId.get(id);
            assert.ok(n);
            seen.add(id);
            if (n.kind === 'battle' || n.kind === 'boss') {
                const e = enemies.find((e) => e.id === n.encounter);
                assert.ok(e && e.chapter === n.chapter && e.boss === (n.kind === 'boss'));
                enemySeen.add(e.id);
            }
            if (n.kind === 'event') {
                const e = events.find((e) => e.id === n.encounter);
                assert.ok(e && e.chapter === n.chapter);
                eventSeen.add(e.id);
            }
            if (!n.next.length) {
                assert.equal(n.id, m.exit);
                const value = { paths: 1, min: 1, max: 1 };
                memo.set(id, value);
                return value;
            }
            let paths = 0,
                min = Infinity,
                max = 0;
            for (const next of n.next) {
                const k = byId.get(next);
                assert.ok(k);
                assert.ok(k.chapter > n.chapter || (k.chapter === n.chapter && k.layer === n.layer + 1));
                if (k.chapter > n.chapter) {
                    assert.equal(n.kind, 'boss');
                    assert.equal(k.chapter, n.chapter + 1);
                    assert.equal(k.layer, 0);
                }
                const a = walk(next);
                paths += a.paths;
                min = Math.min(min, a.min);
                max = Math.max(max, a.max);
            }
            const value = { paths, min: min + (n.kind === 'boss' ? 1 : 0), max: max + (n.kind === 'boss' ? 1 : 0) };
            memo.set(id, value);
            return value;
        }
        const info = walk(m.entry);
        assert.equal(seen.size, m.nodes.length);
        assert.deepEqual([info.min, info.max], [3, 3]);
        assert.ok(info.paths > 1);
        assert.equal(m.nodes.filter((n) => n.kind === 'boss').length, 3);
        minRoutes = Math.min(minRoutes, info.paths);
        maxRoutes = Math.max(maxRoutes, info.paths);
        totalNodes += m.nodes.length;
    }
    assert.equal(enemySeen.size, 15);
    assert.equal(eventSeen.size, 15);
    assert.equal(maps.size, 100);
    for (const bad of [0, -1, 1.5, 0x100000000]) assert.throws(() => createRuneMap(bad), /seed/);
    console.log(
        'RUNE_MAPS=' +
            JSON.stringify({
                maps: maps.size,
                totalNodes,
                enemySeen: enemySeen.size,
                eventSeen: eventSeen.size,
                minRoutes,
                maxRoutes,
            }),
    );
});

test('three distinct starter archetypes use real encounter, carry injury separately from max HP and preserve old saves', () => {
    const archetypes = ['assault', 'warden', 'alchemist'],
        distinct = new Set();
    for (const r of archetypes) {
        const h = createRuneHero(r);
        distinct.add(JSON.stringify(h.deck));
        h.hp = 23;
        const x = createRuneEncounter(h, 'dust-rat', 42);
        assert.equal(x.battle.snapshot().player.hp, 23);
        assert.equal(x.config.playerHp, 60);
        assert.equal(x.config.playerInitialHp, 23);
        const before = x.battle.save();
        h.deck[0] = 'bastion';
        assert.deepEqual(x.battle.save(), before);
        assert.deepEqual(createCardBattle(x.config, 42, clone(before)).save(), before);
    }
    assert.equal(distinct.size, 3);
    assert.throws(() => createRuneHero('constructor'), /unknown starter/);
    const oldConfig = {
        id: 'old',
        playerHp: 60,
        enemyHp: 20,
        energyPerTurn: 3,
        drawPerTurn: 1,
        maxHand: 5,
        cards: [{ id: 'heal', cost: 0, effects: [{ kind: 'heal', amount: 99 }] }],
        deck: ['heal'],
        enemyIntents: [[{ kind: 'damage', amount: 1 }]],
    };
    const old = createCardBattle(oldConfig, 99);
    assert.equal(old.snapshot().player.hp, 60);
    assert.ok(!JSON.parse(old.save().configuration).hasOwnProperty('playerInitialHp'));
    const injured = createCardBattle({ ...oldConfig, playerInitialHp: 7 }, 99);
    assert.equal(injured.snapshot().player.hp, 7);
    assert.equal(injured.dispatch(cardAction(injured, 0)).player.hp, 60);
    assert.throws(() => createCardBattle({ ...oldConfig, playerInitialHp: 0 }, 99), /initial/);
    assert.throws(() => createCardBattle({ ...oldConfig, playerInitialHp: 61 }, 99), /initial/);
    assert.throws(() => createCardBattle({ ...oldConfig, playerInitialHp: 7 }, 99, old.save()), /configuration/);
});
