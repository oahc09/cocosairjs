const assert=require('node:assert/strict');
const {getRuneContent,applyRuneEvent}=require('./oracle/rune-expedition-content.js');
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

module.exports={policy};
