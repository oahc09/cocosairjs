const assert = require('node:assert/strict');
const { test, after } = require('node:test');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '../..');
const build = mkdtempSync(path.join(tmpdir(), 'air-card-battle-'));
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
        path.join(root, 'tools/recipes/card-battle.ts'),
        path.join(root, 'tools/recipes/board-state.ts'),
    ],
    { cwd: root, stdio: 'inherit' },
);
const { createCardBattle } = require(path.join(build, 'card-battle.js'));
const { createSeededRandom } = require(path.join(build, 'board-state.js'));

const effect = (kind, amount) => ({ kind, amount });
const card = (id, cost, ...effects) => ({ id, cost, effects });
const copy = (value) => JSON.parse(JSON.stringify(value));
const target = (c) => (c.effects.some((e) => e.kind === 'damage' || e.kind === 'poison') ? 'enemy' : 'self');
const play = (battle, instance, override) => ({
    kind: 'play',
    revision: battle.snapshot().revision,
    card: instance,
    target: override ?? target(battle.card(instance)),
});
const end = (battle) => ({ kind: 'endTurn', revision: battle.snapshot().revision });
const base = () => ({
    id: 'rune-recipe-test',
    playerHp: 45,
    enemyHp: 36,
    energyPerTurn: 3,
    drawPerTurn: 5,
    maxHand: 8,
    cards: [
        card('strike', 1, effect('damage', 7)),
        card('guard', 1, effect('block', 8)),
        card('venom', 1, effect('poison', 3)),
        card('insight', 1, effect('draw', 2)),
        card('mend', 1, effect('heal', 5)),
        card('surge', 0, effect('energy', 1)),
        card('smite', 2, effect('damage', 13)),
    ],
    deck: ['strike', 'strike', 'guard', 'guard', 'venom', 'insight', 'mend', 'surge', 'smite', 'strike'],
    enemyIntents: [
        [effect('damage', 9)],
        [effect('block', 4), effect('damage', 5)],
        [effect('poison', 3), effect('damage', 4)],
    ],
});
function single(c, extra = {}) {
    return {
        ...base(),
        playerHp: 10,
        enemyHp: 20,
        drawPerTurn: 1,
        maxHand: 3,
        cards: [c],
        deck: [c.id],
        enemyIntents: [[effect('damage', 1)]],
        ...extra,
    };
}
function assertConservation(config, state) {
    const instances = [...state.hand, ...state.draw, ...state.discard].sort((a, b) => a - b);
    assert.deepEqual(
        instances,
        Array.from({ length: config.deck.length }, (_, i) => i),
    );
    assert.ok(state.hand.length <= config.maxHand);
    for (const [actor, max] of [
        [state.player, config.playerHp],
        [state.enemy, config.enemyHp],
    ]) {
        assert.ok(Number.isInteger(actor.hp) && actor.hp >= 0 && actor.hp <= max);
        assert.ok(Number.isInteger(actor.block) && actor.block >= 0 && actor.block <= 999);
        assert.ok(Number.isInteger(actor.poison) && actor.poison >= 0 && actor.poison <= 999);
    }
    assert.ok(state.energy >= 0 && state.energy <= 99 && state.rng > 0 && state.rng <= 0xffffffff);
    assert.ok(
        state.phase === 'player'
            ? state.player.hp > 0 && state.enemy.hp > 0
            : state.phase === 'victory'
              ? state.enemy.hp === 0 && state.player.hp > 0
              : state.player.hp === 0,
    );
}
function rejectUnchanged(battle, action, re) {
    const old = battle.save();
    assert.throws(() => battle.dispatch(action), re);
    assert.deepEqual(battle.save(), old);
}

test('config validation and caller mutation isolation; duplicate definitions/unknown ids/invalid values rejected', () => {
    const cfg = base();
    const battle = createCardBattle(cfg, 42);
    const before = battle.save();
    cfg.deck[0] = 'smite';
    cfg.cards[0].effects[0].amount = 999;
    for (const v of [battle.snapshot(), battle.save().state]) {
        v.hand[0] = 88;
        v.player.hp = 1;
    }
    battle.card(0).effects[0].amount = 999;
    battle.intent()[0].amount = 999;
    assert.deepEqual(battle.save(), before);
    assert.equal(battle.card(0).effects[0].amount, 7);
    for (const invalid of [
        { ...base(), cards: [...base().cards, base().cards[0]] },
        { ...base(), deck: ['unknown'] },
        { ...base(), deck: Array(3) },
        { ...base(), maxHand: 0 },
        { ...base(), energyPerTurn: NaN },
        { ...base(), cards: [card('bad', -1, effect('damage', 1))] },
        { ...base(), cards: [card('bad', 1, effect('draw', 129))], deck: ['bad'] },
        { ...base(), enemyIntents: [[effect('draw', 1)]] },
        { ...base(), enemyIntents: [[effect('damage', -1)]] },
        { ...base(), enemyIntents: Array(2) },
    ])
        assert.throws(() => createCardBattle(invalid, 42), /Card battle/);
    for (const seed of [0, -1, 0x100000000, 1.5, NaN]) assert.throws(() => createCardBattle(base(), seed), /seed/);
});

test('revision fence, invalid target, unaffordable, unowned and arbitrary action fail atomically', () => {
    const battle = createCardBattle(single(card('strike', 1, effect('damage', 6)), { energyPerTurn: 1 }), 1);
    rejectUnchanged(battle, play(battle, 0, 'self'), /target/);
    rejectUnchanged(battle, play(battle, 1, 'enemy'), /not in hand/);
    rejectUnchanged(battle, { kind: 'teleport', revision: 0 }, /unsupported/);
    rejectUnchanged(battle, { kind: 'endTurn', revision: 0, unrelated: 3 }, /invalid/);
    const action = play(battle, 0);
    const state = battle.dispatch(action);
    assert.equal(state.enemy.hp, 14);
    assert.equal(state.energy, 0);
    assert.deepEqual(state.discard, [0]);
    rejectUnchanged(battle, action, /stale/);
    const unaffordable = createCardBattle(single(card('smite', 2, effect('damage', 5)), { energyPerTurn: 1 }), 2);
    rejectUnchanged(unaffordable, play(unaffordable, 0), /insufficient/);
});

test('draw cannot immediately recirculate the played instance; empty piles and reshuffle preserve ownership', () => {
    const cfg = single(card('insight', 0, effect('draw', 128)));
    const battle = createCardBattle(cfg, 3);
    assert.deepEqual(battle.snapshot().hand, [0]);
    const afterPlay = battle.dispatch(play(battle, 0));
    assert.deepEqual(afterPlay.hand, []);
    assert.deepEqual(afterPlay.draw, []);
    assert.deepEqual(afterPlay.discard, [0]);
    const afterTurn = battle.dispatch(end(battle));
    assert.deepEqual(afterTurn.hand, [0]);
    assert.deepEqual(afterTurn.discard, []);
    assertConservation(cfg, afterTurn);
    const duplicates = { ...cfg, deck: ['insight', 'insight', 'insight'], drawPerTurn: 16, maxHand: 2 };
    const b = createCardBattle(duplicates, 4);
    const state = b.snapshot();
    assert.equal(state.hand.length, 2);
    assert.equal(new Set(state.hand).size, 2);
    b.dispatch(play(b, state.hand[0]));
    assertConservation(duplicates, b.snapshot());
    assert.equal(b.snapshot().hand.length, 2);
    assert.ok(!b.snapshot().hand.includes(state.hand[0]));
});

test('block expires on owner turn; poison bypasses shield, decays and heals are clamped', () => {
    const guard = createCardBattle(
        single(card('guard', 1, effect('block', 7)), {
            enemyIntents: [[effect('damage', 9), effect('block', 4)]],
        }),
        5,
    );
    assert.equal(guard.dispatch(play(guard, 0)).player.block, 7);
    const next = guard.dispatch(end(guard));
    assert.equal(next.player.hp, 8);
    assert.equal(next.player.block, 0);
    assert.equal(next.enemy.block, 4);
    const poison = createCardBattle(
        single(card('venom', 1, effect('poison', 3)), {
            enemyIntents: [[effect('block', 8)]],
        }),
        6,
    );
    poison.dispatch(play(poison, 0));
    const afterPoison = poison.dispatch(end(poison));
    assert.equal(afterPoison.enemy.hp, 17);
    assert.equal(afterPoison.enemy.poison, 2);
    assert.equal(afterPoison.enemy.block, 8);
    poison.dispatch(play(poison, 0));
    const nextPoison = poison.dispatch(end(poison));
    assert.equal(nextPoison.enemy.hp, 12);
    assert.equal(nextPoison.enemy.poison, 4);
    const healing = createCardBattle(
        single(card('heal', 0, effect('heal', 999), effect('energy', 999), effect('block', 999)), {
            enemyIntents: [[effect('poison', 2)]],
        }),
        7,
    );
    healing.dispatch(end(healing)); // poison bypasses shield at start of player turn
    assert.equal(healing.snapshot().player.hp, 8);
    const healed = healing.dispatch(play(healing, 0));
    assert.equal(healed.player.hp, 10);
    assert.equal(healed.energy, 99);
    assert.equal(healed.player.block, 999);
});

test('victory/defeat stop later effects; terminal command is not accepted; poison lethal stops enemy intent', () => {
    const win = createCardBattle(single(card('finish', 1, effect('damage', 999), effect('energy', 99))), 9);
    const victory = win.dispatch(play(win, 0));
    assert.equal(victory.phase, 'victory');
    assert.equal(victory.energy, 2); // later effect not run
    assert.deepEqual(victory.discard, [0]);
    rejectUnchanged(win, end(win), /terminal/);
    const lose = createCardBattle(
        single(card('heal', 1, effect('heal', 1)), {
            enemyIntents: [[effect('damage', 999), effect('heal', 999)]],
        }),
        10,
    );
    const defeat = lose.dispatch(end(lose));
    assert.equal(defeat.phase, 'defeat');
    assert.equal(defeat.player.hp, 0);
    rejectUnchanged(lose, end(lose), /terminal/);
    const poison = createCardBattle(
        single(card('poison', 0, effect('poison', 999)), {
            enemyIntents: [[effect('damage', 999)]],
        }),
        11,
    );
    poison.dispatch(play(poison, 0));
    const terminal = poison.dispatch(end(poison));
    assert.equal(terminal.phase, 'victory');
    assert.equal(terminal.player.hp, 10);
});

test('save replay validates exact canonical config, revision/seed/history and entire stable state', () => {
    const cfg = base();
    const battle = createCardBattle(cfg, 15);
    const first = battle.snapshot().hand.find((instance) => battle.card(instance).cost <= battle.snapshot().energy);
    battle.dispatch(play(battle, first));
    battle.dispatch(end(battle));
    const saved = copy(battle.save());
    const restored = createCardBattle({ ...cfg, cards: [...cfg.cards].reverse() }, 15, saved);
    assert.deepEqual(restored.save(), saved);
    const old = restored.snapshot();
    saved.state.player.hp = 0;
    assert.deepEqual(restored.snapshot(), old);
    for (const mutate of [
        (s) => {
            s.schema = 2;
        },
        (s) => {
            s.seed = 16;
        },
        (s) => {
            s.configuration = 'bad';
        },
        (s) => {
            s.state.rng = 0;
        },
        (s) => {
            s.state.hand.push(s.state.hand[0]);
        },
        (s) => {
            s.state.draw.length++;
        },
        (s) => {
            s.state.enemy.hp = 1;
        },
        (s) => {
            s.state.turn++;
        },
        (s) => {
            s.actions[0].revision = 1;
        },
        (s) => {
            s.actions.push(s.actions[0]);
        },
        (s) => {
            s.actions = Array(2);
        },
        (s) => {
            s.actions = Array.from({ length: 4097 }, () => ({ kind: 'endTurn', revision: 0 }));
        },
        (s) => {
            s.state.extra = 'bad';
        },
    ]) {
        const broken = copy(battle.save());
        mutate(broken);
        assert.throws(() => createCardBattle(cfg, 15, broken), /Card battle/);
    }
    assert.throws(() => createCardBattle({ ...cfg, enemyHp: cfg.enemyHp + 1 }, 15, battle.save()), /configuration/);
});

test('action budget bounds stalled battles and save replay; rejection leaves history and RNG unchanged', () => {
    const cfg = single(card('guard', 0, effect('block', 1)), { enemyIntents: [[effect('block', 1)]] });
    const battle = createCardBattle(cfg, 19);
    for (let i = 0; i < 4096; i++) battle.dispatch(end(battle));
    const state = battle.snapshot();
    assert.equal(state.phase, 'player');
    assert.equal(state.revision, 4096);
    assert.equal(state.turn, 4097);
    assertConservation(cfg, state);
    rejectUnchanged(battle, end(battle), /budget/);
    const saved = battle.save();
    const restored = createCardBattle(cfg, 19, copy(saved));
    assert.deepEqual(restored.save(), saved);
    saved.actions[0].revision = 7;
    assert.equal(restored.save().actions[0].revision, 0);
});

test('100 fixed-seed full battle simulations, legal conservation, mid-run and terminal replay exact', () => {
    const stats = { battles: 100, victory: 0, defeat: 0, actions: 0, midRestores: 0, uniqueOutcomes: new Set() };
    for (let seed = 1; seed <= 100; seed++) {
        const cfg = base();
        const b = createCardBattle(cfg, seed);
        const ai = createSeededRandom(seed + 0x1000);
        let restored = null;
        for (let i = 0; i < 300 && b.snapshot().phase === 'player'; i++) {
            const state = b.snapshot();
            assertConservation(cfg, state);
            const affordable = state.hand.filter((x) => b.card(x).cost <= state.energy);
            const action =
                seed <= 20 || !affordable.length || ai.next() < 0.15
                    ? end(b)
                    : play(b, affordable[Math.floor(ai.next() * affordable.length)]);
            const actual = b.dispatch(action);
            assertConservation(cfg, actual);
            stats.actions++;
            if (i === 2) {
                restored = createCardBattle(cfg, seed, copy(b.save()));
                stats.midRestores++;
            } else if (restored) {
                assert.deepEqual(restored.dispatch(action), actual);
            }
        }
        const final = b.snapshot();
        assert.notEqual(final.phase, 'player', 'simulation must terminate within action budget');
        stats[final.phase]++;
        const saved = b.save();
        assert.deepEqual(createCardBattle(cfg, seed, copy(saved)).save(), saved);
        if (restored) assert.deepEqual(restored.save(), saved);
        stats.uniqueOutcomes.add(crypto.createHash('sha256').update(JSON.stringify(saved.actions)).digest('hex'));
    }
    assert.ok(stats.victory > 0 && stats.defeat > 0);
    assert.ok(stats.midRestores > 80 && stats.uniqueOutcomes.size > 50);
    console.log('BATTLE_SIMULATION=' + JSON.stringify({ ...stats, uniqueOutcomes: stats.uniqueOutcomes.size }));
});
