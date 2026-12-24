"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createRuneCampaign = void 0;
/** Optional original Rune Expedition campaign. All game mutations are command
 * transactions; rendering, input, and durable storage belong to the caller.
 */
const board_state_1 = require("./board-state");
const rune_expedition_content_1 = require("./rune-expedition-content");
const MAX_COMMANDS = 32768;
const RULES_REVISION = 'rune-campaign-1';
const owned = (value) => JSON.parse(JSON.stringify(value));
function requireRun(condition, message) {
    if (!condition)
        throw new Error('Rune campaign: ' + message);
}
function exact(value, keys, message) {
    requireRun(value !== null && typeof value === 'object' && !Array.isArray(value), message);
    requireRun(Object.keys(value).length === keys.length &&
        keys.every((key) => Object.prototype.hasOwnProperty.call(value, key)), message);
}
function integer(value, low, high, message) {
    requireRun(typeof value === 'number' && Number.isInteger(value) && value >= low && value <= high, message);
    return value;
}
function id(value, message) {
    requireRun(typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value), message);
    return value;
}
function same(expected, actual) {
    if (expected === null || typeof expected !== 'object')
        return expected === actual;
    if (actual === null || typeof actual !== 'object' || Array.isArray(expected) !== Array.isArray(actual))
        return false;
    if (Array.isArray(expected) && Array.isArray(actual) && expected.length !== actual.length)
        return false;
    const a = expected, b = actual;
    const keys = Object.keys(a);
    return (Object.keys(b).length === keys.length &&
        keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && same(a[key], b[key])));
}
function copyBattleAction(input) {
    requireRun(input !== null && typeof input === 'object', 'invalid battle command');
    const kind = input.kind;
    if (kind === 'play') {
        exact(input, ['kind', 'revision', 'card', 'target'], 'invalid play command');
        requireRun(input.target === 'self' || input.target === 'enemy', 'invalid target');
        return {
            kind,
            revision: integer(input.revision, 0, 4096, 'invalid battle revision'),
            card: integer(input.card, 0, 127, 'invalid card instance'),
            target: input.target,
        };
    }
    requireRun(kind === 'endTurn', 'invalid battle command kind');
    exact(input, ['kind', 'revision'], 'invalid end turn command');
    return { kind, revision: integer(input.revision, 0, 4096, 'invalid battle revision') };
}
function copyCommand(input) {
    requireRun(input !== null && typeof input === 'object', 'invalid command');
    const kind = input.kind;
    const keys = ['kind', 'revision'];
    switch (kind) {
        case 'route': {
            exact(input, [...keys, 'node'], 'invalid route command');
            return {
                kind,
                revision: integer(input.revision, 0, MAX_COMMANDS, 'invalid revision'),
                node: id(input.node, 'invalid node'),
            };
        }
        case 'battle': {
            exact(input, [...keys, 'action'], 'invalid battle command');
            return {
                kind,
                revision: integer(input.revision, 0, MAX_COMMANDS, 'invalid revision'),
                action: copyBattleAction(input.action),
            };
        }
        case 'reward': {
            exact(input, [...keys, 'card'], 'invalid reward command');
            return {
                kind,
                revision: integer(input.revision, 0, MAX_COMMANDS, 'invalid revision'),
                card: input.card === null ? null : id(input.card, 'invalid reward'),
            };
        }
        case 'event': {
            exact(input, [...keys, 'choice'], 'invalid event command');
            return {
                kind,
                revision: integer(input.revision, 0, MAX_COMMANDS, 'invalid revision'),
                choice: id(input.choice, 'invalid choice'),
            };
        }
        case 'buy': {
            exact(input, [...keys, 'offer'], 'invalid buy command');
            return {
                kind,
                revision: integer(input.revision, 0, MAX_COMMANDS, 'invalid revision'),
                offer: id(input.offer, 'invalid offer'),
            };
        }
        case 'leave-shop': {
            exact(input, keys, 'invalid leave shop command');
            return { kind, revision: integer(input.revision, 0, MAX_COMMANDS, 'invalid revision') };
        }
        case 'rest': {
            exact(input, [...keys, 'choice'], 'invalid rest command');
            requireRun(input.choice === 'heal' || input.choice === 'leave', 'invalid rest choice');
            return {
                kind,
                revision: integer(input.revision, 0, MAX_COMMANDS, 'invalid revision'),
                choice: input.choice,
            };
        }
        default:
            throw new Error('Rune campaign: unsupported command');
    }
}
/** Domain-separated deterministic node seeds. Retry/rejected commands have no
 * RNG effect, since every set of offers derives from the original seed and ID.
 */
function nodeSeed(seed, node, domain) {
    let hash = (seed ^ 0x811c9dc5) >>> 0;
    for (const c of domain + ':' + node)
        hash = Math.imul(hash ^ c.charCodeAt(0), 0x01000193) >>> 0;
    return hash || 1;
}
function choices(seed, pool, count) {
    const r = (0, board_state_1.createSeededRandom)(seed), list = [...pool];
    for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(r.next() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
    }
    return list.slice(0, count);
}
function createRuneCampaign(seed, archetype, saved) {
    // Both helpers validate seed and archetype; keep immutable owned content and map.
    const map = (0, rune_expedition_content_1.createRuneMap)(seed);
    const hero = (0, rune_expedition_content_1.createRuneHero)(archetype);
    const content = (0, rune_expedition_content_1.getRuneContent)();
    const signature = JSON.stringify({ rules: RULES_REVISION, content });
    const nodes = new Map(map.nodes.map((node) => [node.id, node]));
    const cardIds = content.cards.map((card) => card.id);
    const byCard = new Map(content.cards.map((card) => [card.id, card]));
    const history = [];
    let active = null;
    let state = {
        revision: 0,
        phase: 'route',
        hero,
        current: null,
        available: [map.entry],
        visited: [],
        completed: [],
        bosses: [],
        battleSeed: null,
        battle: null,
        reward: [],
        shop: [],
        lastBattle: null,
    };
    function current(next) {
        const node = next.current === null ? undefined : nodes.get(next.current);
        requireRun(node, 'no current node');
        return node;
    }
    function finishNode(next) {
        const node = current(next);
        requireRun(!next.completed.includes(node.id), 'node already completed');
        next.completed.push(node.id);
        next.battleSeed = null;
        next.battle = null;
        next.reward = [];
        next.shop = [];
        if (node.next.length === 0) {
            // Only the final boss may close a successful campaign.
            requireRun(node.kind === 'boss' && node.id === map.exit && next.bosses.length === 3 && next.hero.hp > 0, 'invalid campaign exit');
            next.phase = 'victory';
            next.available = [];
        }
        else {
            next.phase = 'route';
            next.available = [...node.next];
        }
    }
    function enter(next, node) {
        next.current = node.id;
        next.visited.push(node.id);
        next.available = [];
        switch (node.kind) {
            case 'battle':
            case 'boss': {
                const seed2 = nodeSeed(seed, node.id, 'battle');
                const b = (0, rune_expedition_content_1.createRuneEncounter)(next.hero, node.encounter, seed2).battle;
                next.phase = 'battle';
                next.battleSeed = seed2;
                next.battle = b.snapshot();
                return b;
            }
            case 'event':
                next.phase = 'event';
                break;
            case 'rest':
                next.phase = 'rest';
                break;
            case 'shop':
                next.phase = 'shop';
                next.shop = choices(nodeSeed(seed, node.id, 'shop'), cardIds, 3).map((card, index) => {
                    const info = byCard.get(card);
                    return {
                        id: node.id + '-offer-' + index,
                        card,
                        price: 16 + info.cost * 5 + (info.rarity === 'rare' ? 9 : 0) + node.chapter * 2,
                        bought: false,
                    };
                });
                break;
        }
        return null;
    }
    function dispatch(commandInput) {
        const command = copyCommand(commandInput);
        requireRun(state.phase !== 'victory' && state.phase !== 'defeat', 'campaign is terminal');
        requireRun(command.revision === state.revision, 'stale/duplicate campaign revision');
        requireRun(state.revision < MAX_COMMANDS, 'campaign command budget exhausted');
        const next = owned(state);
        let nextActive = active;
        switch (command.kind) {
            case 'route': {
                requireRun(next.phase === 'route' && next.available.includes(command.node), 'unavailable route');
                requireRun(!next.visited.includes(command.node), 'node already visited');
                const node = nodes.get(command.node);
                requireRun(node, 'unknown node');
                nextActive = enter(next, node);
                break;
            }
            case 'battle': {
                requireRun(next.phase === 'battle' && active && next.battle && next.battleSeed !== null, 'no active battle');
                const node = current(next);
                // Validate the outer phase and node before invoking the inner atomic dispatcher.
                requireRun(node.kind === 'battle' || node.kind === 'boss', 'invalid battle node');
                const result = active.dispatch(command.action);
                next.hero.hp = result.player.hp;
                next.battle = result;
                if (result.phase !== 'player') {
                    const won = result.phase === 'victory';
                    next.lastBattle = {
                        encounter: node.encounter,
                        won,
                        turns: result.turn,
                        actions: result.revision,
                        remainingHp: result.player.hp,
                    };
                    nextActive = null;
                    if (!won) {
                        next.phase = 'defeat';
                        next.available = [];
                    }
                    else {
                        next.hero.gold = Math.min(9999, next.hero.gold + (node.kind === 'boss' ? 24 + 8 * node.chapter : 10 + 3 * node.chapter));
                        if (node.kind === 'boss')
                            next.bosses.push(node.encounter);
                        next.phase = 'reward';
                        next.reward = choices(nodeSeed(seed, node.id, 'reward'), cardIds, 3);
                        next.battle = null;
                        next.battleSeed = null;
                    }
                }
                break;
            }
            case 'reward': {
                requireRun(next.phase === 'reward', 'not in reward phase');
                if (command.card !== null) {
                    requireRun(next.reward.includes(command.card), 'unavailable reward card');
                    requireRun(next.hero.deck.length < 128, 'deck full');
                    next.hero.deck.push(command.card);
                }
                finishNode(next);
                break;
            }
            case 'event': {
                requireRun(next.phase === 'event', 'not in event phase');
                const node = current(next);
                requireRun(node.kind === 'event' && node.encounter, 'invalid event node');
                next.hero = (0, rune_expedition_content_1.applyRuneEvent)(next.hero, node.encounter, command.choice);
                finishNode(next);
                break;
            }
            case 'buy': {
                requireRun(next.phase === 'shop', 'not in shop');
                const offer = next.shop.find((item) => item.id === command.offer);
                requireRun(offer && !offer.bought, 'offer unavailable');
                requireRun(next.hero.gold >= offer.price, 'unaffordable offer');
                requireRun(next.hero.deck.length < 128, 'deck full');
                next.hero.gold -= offer.price;
                next.hero.deck.push(offer.card);
                offer.bought = true;
                break;
            }
            case 'leave-shop': {
                requireRun(next.phase === 'shop', 'not in shop');
                finishNode(next);
                break;
            }
            case 'rest': {
                requireRun(next.phase === 'rest', 'not at rest');
                if (command.choice === 'heal')
                    next.hero.hp = Math.min(next.hero.maxHp, next.hero.hp + Math.ceil(next.hero.maxHp / 4));
                finishNode(next);
                break;
            }
        }
        next.revision++;
        state = next;
        active = nextActive;
        history.push(command);
        return owned(state);
    }
    if (saved !== undefined) {
        exact(saved, ['schema', 'signature', 'seed', 'archetype', 'commands', 'state'], 'invalid save');
        requireRun(saved.schema === 1 && saved.signature === signature && saved.seed === seed && saved.archetype === archetype, 'save identity mismatch');
        requireRun(Array.isArray(saved.commands) && saved.commands.length <= MAX_COMMANDS, 'invalid command history');
        for (let i = 0; i < saved.commands.length; i++) {
            requireRun(Object.prototype.hasOwnProperty.call(saved.commands, i), 'sparse command history');
            dispatch(copyCommand(saved.commands[i]));
        }
        requireRun(same(state, saved.state), 'save state disagrees with replay');
    }
    return {
        snapshot: () => owned(state),
        map: () => owned(map),
        battleCard: (instance) => {
            requireRun(active && state.phase === 'battle', 'no active battle');
            return active.card(instance);
        },
        battleIntent: () => {
            requireRun(active && state.phase === 'battle', 'no active battle');
            return active.intent();
        },
        dispatch,
        save: () => ({
            schema: 1,
            signature,
            seed,
            archetype,
            commands: history.map((command) => copyCommand(command)),
            state: owned(state),
        }),
    };
}
exports.createRuneCampaign = createRuneCampaign;
