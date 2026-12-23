const assert = require('node:assert/strict');
const { test, after } = require('node:test');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const build = mkdtempSync(path.join(tmpdir(), 'air-rune-run-'));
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
        path.join(root, 'tools/recipes/rune-expedition-run.ts'),
    ],
    { cwd: root, stdio: 'inherit' },
);
const { createRuneCampaign } = require(path.join(build, 'rune-expedition-run.js'));
const { getRuneContent, applyRuneEvent } = require(path.join(build, 'rune-expedition-content.js'));
const content = getRuneContent(),
    cards = new Map(content.cards.map((c) => [c.id, c])),
    enemies = new Map(content.enemies.map((e) => [e.id, e])),
    events = new Map(content.events.map((e) => [e.id, e]));
const copy = (v) => JSON.parse(JSON.stringify(v));
const target = (c) => (c.effects.some((e) => e.kind === 'damage' || e.kind === 'poison') ? 'enemy' : 'self');
const command = (run, kind, fields = {}) => ({ kind, revision: run.snapshot().revision, ...fields });
function rejectUnchanged(run, cmd, re) {
    const before = run.save();
    assert.throws(() => run.dispatch(cmd), re);
    assert.deepEqual(run.save(), before);
}
function value(card, role) {
    const weights =
        role === 'assault'
            ? { damage: 1.2, poison: 1.4, block: 0.7, heal: 1.4, draw: 2.4, energy: 3.8 }
            : role === 'warden'
              ? { damage: 1.1, poison: 1.6, block: 1.0, heal: 1.7, draw: 2.4, energy: 3.8 }
              : { damage: 1.15, poison: 2.2, block: 0.8, heal: 1.5, draw: 2.5, energy: 3.8 };
    return card.effects.reduce((n, e) => n + weights[e.kind] * e.amount, 0) / (card.cost + 0.65);
}
function battleCommand(run, role, passive = false) {
    const s = run.snapshot(),
        b = s.battle;
    if (passive) return command(run, 'battle', { action: { kind: 'endTurn', revision: b.revision } });
    const incoming = run
        .battleIntent()
        .filter((e) => e.kind === 'damage')
        .reduce((n, e) => n + e.amount, 0);
    const affordable = b.hand
        .map((instance) => ({ instance, card: run.battleCard(instance) }))
        .filter((x) => x.card.cost <= b.energy);
    const missing = s.hero.maxHp - b.player.hp;
    const score = ({ card }) => {
        let d = 0,
            p = 0,
            def = 0,
            h = 0,
            dr = 0,
            en = 0;
        for (const e of card.effects) {
            if (e.kind === 'damage') d += e.amount;
            else if (e.kind === 'poison') p += e.amount;
            else if (e.kind === 'block') def += e.amount;
            else if (e.kind === 'heal') h += e.amount;
            else if (e.kind === 'draw') dr += e.amount;
            else if (e.kind === 'energy') en += e.amount;
        }
        const netDamage = Math.max(0, d - b.enemy.block);
        if (netDamage >= b.enemy.hp) return 10000 + Math.min(missing, h) + en - card.cost;
        const remaining = Math.max(0, b.enemy.hp - netDamage);
        const venom = Math.min(remaining, b.enemy.poison + p);
        if (venom >= remaining && p > 0) return 9000 + Math.min(missing, h) - card.cost;
        // Direct defense gains value only while incoming damage remains.
        const prevent = Math.min(def, Math.max(0, incoming - b.player.block));
        const healed = Math.min(h, missing);
        const poisonValue = Math.min(remaining, p * Math.min(4, 1 + Math.max(0, remaining - 8) / 10));
        const drawValue = Math.min(dr, 10 - b.hand.length + 1) * (b.energy > card.cost ? 4 : en ? 3 : 0.1);
        const energyValue = Math.min(99 - b.energy, en) * 5;
        const danger = b.player.hp < 20 ? 1.7 : 1.0;
        const strikeWeight = role === 'assault' ? 1.2 : 1.0;
        const poisonWeight = role === 'alchemist' ? 1.2 : 1.0;
        return (
            (netDamage * strikeWeight +
                poisonValue * poisonWeight +
                prevent * 1.25 * danger +
                healed * 1.8 * danger +
                drawValue +
                energyValue) /
            (card.cost + 0.65)
        );
    };
    affordable.sort((a, b) => score(b) - score(a) || a.instance - b.instance);
    const best = affordable[0];
    return best && score(best) > 0.01
        ? command(run, 'battle', {
              action: { kind: 'play', revision: b.revision, card: best.instance, target: target(best.card) },
          })
        : command(run, 'battle', { action: { kind: 'endTurn', revision: b.revision } });
}
function policy(run, role, passive = false) {
    const s = run.snapshot(),
        map = run.map(),
        by = new Map(map.nodes.map((n) => [n.id, n]));
    switch (s.phase) {
        case 'route': {
            const ratio = s.hero.hp / s.hero.maxHp;
            function priority(n) {
                if (n.kind === 'boss') return 100;
                if (n.kind === 'rest') return ratio < 0.83 ? 60 : 18;
                if (n.kind === 'shop') return s.hero.gold >= 21 && s.hero.deck.length < 17 ? 45 : 8;
                if (n.kind === 'event') return ratio < 0.65 ? 52 : 36;
                if (n.kind === 'battle') return ratio > 0.8 && s.hero.deck.length < 16 ? 40 : ratio < 0.45 ? 1 : 25;
                return 0;
            }
            const nodes = s.available
                .map((id) => by.get(id))
                .sort((a, b) => priority(b) - priority(a) || a.id.localeCompare(b.id));
            return command(run, 'route', { node: nodes[0].id });
        }
        case 'battle':
            return battleCommand(run, role, passive);
        case 'reward': {
            const c = s.reward
                .map((id) => cards.get(id))
                .sort((a, b) => value(b, role) - value(a, role) || a.id.localeCompare(b.id))[0];
            const average =
                s.hero.deck.map((id) => value(cards.get(id), role)).reduce((a, b) => a + b, 0) / s.hero.deck.length;
            return command(run, 'reward', {
                card: c && s.hero.deck.length < 18 && value(c, role) > average * 0.93 ? c.id : null,
            });
        }
        case 'event': {
            const e = events.get(by.get(s.current).encounter);
            let best = { id: 'leave', score: 0 };
            for (const option of e.choices) {
                try {
                    const result = applyRuneEvent(s.hero, e.id, option.id);
                    const avg = (deck) =>
                        deck.map((id) => value(cards.get(id), role)).reduce((a, b) => a + b, 0) / deck.length;
                    const score =
                        (result.hp - s.hero.hp) * 2 +
                        (result.maxHp - s.hero.maxHp) * 2.8 +
                        (result.gold - s.hero.gold) * 0.18 +
                        (avg(result.deck) - avg(s.hero.deck)) * 12 +
                        (result.deck.length - s.hero.deck.length) * 0.6;
                    if (score > best.score) best = { id: option.id, score };
                } catch {}
            }
            return command(run, 'event', { choice: best.id });
        }
        case 'shop': {
            const offer = s.shop
                .filter((x) => !x.bought && x.price <= s.hero.gold)
                .sort((a, b) => value(cards.get(b.card), role) - value(cards.get(a.card), role))[0];
            const avg =
                s.hero.deck.map((id) => value(cards.get(id), role)).reduce((a, b) => a + b, 0) / s.hero.deck.length;
            if (offer && s.hero.deck.length < 17 && value(cards.get(offer.card), role) > avg * 0.97)
                return command(run, 'buy', { offer: offer.id });
            return command(run, 'leave-shop');
        }
        case 'rest':
            return command(run, 'rest', { choice: 'heal' });
        default:
            throw Error('terminal policy');
    }
}
function checkState(run) {
    const s = run.snapshot(),
        map = run.map(),
        by = new Map(map.nodes.map((n) => [n.id, n]));
    assert.ok(s.hero.hp >= 0 && s.hero.hp <= s.hero.maxHp);
    assert.ok(s.hero.gold >= 0 && s.hero.gold <= 9999);
    assert.ok(s.hero.deck.length >= 1 && s.hero.deck.length <= 128);
    assert.ok(s.hero.deck.every((c) => cards.has(c)));
    assert.equal(new Set(s.visited).size, s.visited.length);
    assert.equal(new Set(s.completed).size, s.completed.length);
    assert.ok(s.completed.every((n) => s.visited.includes(n)));
    assert.equal(new Set(s.bosses).size, s.bosses.length);
    if (s.phase === 'route') {
        assert.ok(s.available.length > 0);
        assert.deepEqual(s.available, s.current ? by.get(s.current).next : [map.entry]);
    }
    if (s.phase === 'battle') {
        assert.equal(s.hero.hp, s.battle.player.hp);
        assert.ok(s.battleSeed > 0);
    }
    if (s.phase === 'victory') {
        assert.equal(s.current, map.exit);
        assert.equal(s.bosses.length, 3);
        assert.ok(s.hero.hp > 0);
        assert.deepEqual(s.available, []);
        assert.equal(s.completed.length, 21);
    }
    if (s.phase === 'defeat') assert.equal(s.hero.hp, 0);
}
function simulate(seed, role, { restore = false, passive = false } = {}) {
    const run = createRuneCampaign(seed, role);
    const restores = new Set(),
        stats = { actions: 0, buys: 0, rewards: 0, events: 0, rests: 0 };
    let continuation = null;
    for (let i = 0; i < 3000; i++) {
        checkState(run);
        const phase = run.snapshot().phase;
        if (phase === 'victory' || phase === 'defeat') break;
        if (restore && !restores.has(phase)) {
            const reconstructed = createRuneCampaign(seed, role, copy(run.save()));
            assert.deepEqual(reconstructed.save(), run.save());
            restores.add(phase);
            if (phase === 'battle' && !continuation && run.snapshot().battle.revision === 0)
                continuation = reconstructed;
        }
        const act = policy(run, role, passive);
        const older = run.snapshot().revision;
        const result = run.dispatch(act);
        assert.equal(result.revision, older + 1);
        if (continuation) assert.deepEqual(continuation.dispatch(act), result);
        stats.actions++;
        if (act.kind === 'buy') stats.buys++;
        if (act.kind === 'reward') stats.rewards++;
        if (act.kind === 'event') stats.events++;
        if (act.kind === 'rest') stats.rests++;
    }
    const s = run.snapshot();
    assert.notEqual(s.phase, 'route', 'budget exhausted');
    assert.ok(s.phase === 'victory' || s.phase === 'defeat', 'simulation did not end');
    checkState(run);
    if (restore) {
        assert.deepEqual(createRuneCampaign(seed, role, copy(run.save())).save(), run.save());
        if (continuation) assert.deepEqual(continuation.save(), run.save());
    }
    return {
        run,
        stats,
        restores: [...restores],
        seed,
        role,
        phase: s.phase,
        bosses: s.bosses.length,
        hp: s.hero.hp,
        visited: s.visited.length,
        lastBattle: s.lastBattle,
        deck: s.hero.deck,
    };
}

test('campaign commands are revision fenced, route and battle negatives do not mutate, exact snapshot restoration and isolation', () => {
    const run = createRuneCampaign(42, 'assault'),
        s = run.snapshot();
    rejectUnchanged(run, command(run, 'route', { node: 'c3-l6-0' }), /unavailable route/);
    rejectUnchanged(run, command(run, 'buy', { offer: 'nope' }), /not in shop/);
    const enter = command(run, 'route', { node: run.map().entry });
    const battle = run.dispatch(enter);
    assert.equal(battle.phase, 'battle');
    rejectUnchanged(run, enter, /stale/);
    rejectUnchanged(run, command(run, 'event', { choice: 'leave' }), /not in event/);
    const card = battle.battle.hand[0];
    rejectUnchanged(
        run,
        command(run, 'battle', {
            action: {
                kind: 'play',
                revision: battle.battle.revision,
                card,
                target: target(run.battleCard(card)) === 'enemy' ? 'self' : 'enemy',
            },
        }),
        /target/,
    );
    const actual = run.dispatch(battleCommand(run, 'assault'));
    assert.equal(actual.battle.revision, 1);
    const saved = copy(run.save());
    const re = createRuneCampaign(42, 'assault', saved);
    assert.deepEqual(re.save(), saved);
    saved.state.hero.hp = 1;
    saved.commands[0].node = 'bad';
    assert.deepEqual(re.snapshot(), actual);
    for (const mutate of [
        (s) => {
            s.signature = 'bad';
        },
        (s) => {
            s.seed++;
        },
        (s) => {
            s.commands[0].node = 'c3-l6-0';
        },
        (s) => {
            s.state.battle.rng = 0;
        },
        (s) => {
            s.state.hero.gold = 9999;
        },
        (s) => {
            s.state.visited.push('bad');
        },
    ]) {
        const bad = copy(run.save());
        mutate(bad);
        assert.throws(() => createRuneCampaign(42, 'assault', bad), /Rune campaign|Card battle/);
    }
});

test('real campaign defeat locks all commands; defeated state is restorable', () => {
    const { run, phase } = simulate(42, 'assault', { passive: true, restore: true });
    assert.equal(phase, 'defeat');
    rejectUnchanged(run, command(run, 'route', { node: run.map().entry }), /terminal/);
});

test('full seeded campaign runs for all three archetypes exercise actual route, battles, rewards and encounters', () => {
    const results = [],
        successful = { assault: 0, warden: 0, alchemist: 0 };
    const roles = Object.keys(successful);
    for (const r of roles) {
        for (const seed of [11, 37, 83, 101, 257, 911, 1024, 4096, 8191, 12345, 54321, 98765]) {
            const x = simulate(seed, r, { restore: false });
            results.push({ ...x, run: undefined, deck: undefined, restores: undefined });
            if (x.phase === 'victory') successful[r]++;
        }
    }
    console.log('CAMPAIGN_BATCH=' + JSON.stringify({ success: successful, results }));
    for (const r of roles) {
        const winner = results.find((x) => x.role === r && x.phase === 'victory');
        assert.ok(winner, 'no full rule victory for ' + r);
        const restored = simulate(winner.seed, r, { restore: true });
        assert.equal(restored.phase, 'victory');
        assert.equal(restored.bosses, 3);
        assert.equal(restored.visited, 21);
        assert.ok(
            restored.restores.includes('battle') &&
                restored.restores.includes('reward') &&
                restored.restores.includes('route'),
        );
        console.log(
            'CAMPAIGN_RESTORED_VICTORY=' +
                JSON.stringify({
                    role: r,
                    seed: winner.seed,
                    stats: restored.stats,
                    phases: restored.restores,
                    hp: restored.hp,
                    bosses: restored.bosses,
                }),
        );
    }
});

test('actual phases reject invalid rewards, event re-entry, shop re-buy; saves at reward and shop are exact', () => {
    let rewardChecked = false,
        shopChecked = false,
        eventChecked = false;
    for (const seed of [11, 37, 83, 101, 257, 911, 1024, 4096]) {
        const run = createRuneCampaign(seed, 'assault');
        for (let i = 0; i < 1000; i++) {
            const s = run.snapshot();
            if (s.phase === 'defeat' || s.phase === 'victory') break;
            if (s.phase === 'reward' && !rewardChecked) {
                rejectUnchanged(run, command(run, 'reward', { card: 'not-in-reward' }), /unavailable/);
                const paired = createRuneCampaign(seed, 'assault', copy(run.save()));
                const act = command(run, 'reward', { card: s.reward[0] });
                assert.deepEqual(paired.dispatch(act), run.dispatch(act));
                rejectUnchanged(run, command(run, 'reward', { card: s.reward[0] }), /reward phase/);
                rewardChecked = true;
                continue;
            }
            if (s.phase === 'event' && !eventChecked) {
                rejectUnchanged(run, command(run, 'event', { choice: 'not-a-choice' }), /unknown/);
                run.dispatch(command(run, 'event', { choice: 'leave' }));
                rejectUnchanged(run, command(run, 'event', { choice: 'leave' }), /event phase/);
                eventChecked = true;
                continue;
            }
            if (s.phase === 'shop' && !shopChecked) {
                rejectUnchanged(run, command(run, 'buy', { offer: 'wrong' }), /unavailable/);
                const offer = s.shop.find((x) => x.price <= s.hero.gold);
                if (offer) {
                    const paired = createRuneCampaign(seed, 'assault', copy(run.save()));
                    const act = command(run, 'buy', { offer: offer.id });
                    assert.deepEqual(paired.dispatch(act), run.dispatch(act));
                    rejectUnchanged(run, command(run, 'buy', { offer: offer.id }), /unavailable/);
                    assert.equal(run.snapshot().hero.gold, s.hero.gold - offer.price);
                    assert.equal(run.snapshot().hero.deck.length, s.hero.deck.length + 1);
                    assert.deepEqual(createRuneCampaign(seed, 'assault', copy(run.save())).save(), run.save());
                    run.dispatch(command(run, 'leave-shop'));
                    rejectUnchanged(run, command(run, 'buy', { offer: offer.id }), /not in shop/);
                    shopChecked = true;
                    continue;
                }
            }
            run.dispatch(policy(run, 'assault'));
            if (rewardChecked && shopChecked && eventChecked) return;
        }
    }
    assert.deepEqual(
        { rewardChecked, shopChecked, eventChecked },
        { rewardChecked: true, shopChecked: true, eventChecked: true },
    );
});
