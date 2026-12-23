/** Optional original Rune Expedition campaign. All game mutations are command
 * transactions; rendering, input, and durable storage belong to the caller.
 */
import { createSeededRandom } from './board-state';
import type { BattleAction, BattleCard, BattleEffect, CardBattle, CardBattleState } from './card-battle';
import {
    applyRuneEvent,
    createRuneEncounter,
    createRuneHero,
    createRuneMap,
    getRuneContent,
    type CardRole,
    type RuneHero,
    type RuneMap,
    type RuneNode,
} from './rune-expedition-content';

export type RuneArchetype = Exclude<CardRole, 'utility'>;
export type RunePhase = 'route' | 'battle' | 'reward' | 'event' | 'shop' | 'rest' | 'victory' | 'defeat';
export type RuneOffer = { id: string; card: string; price: number; bought: boolean };
export type RuneCommand =
    | { kind: 'route'; revision: number; node: string }
    | { kind: 'battle'; revision: number; action: BattleAction }
    | { kind: 'reward'; revision: number; card: string | null }
    | { kind: 'event'; revision: number; choice: string }
    | { kind: 'buy'; revision: number; offer: string }
    | { kind: 'leave-shop'; revision: number }
    | { kind: 'rest'; revision: number; choice: 'heal' | 'leave' };

export interface RuneCampaignState {
    revision: number;
    phase: RunePhase;
    hero: RuneHero;
    current: string | null;
    available: string[];
    visited: string[];
    completed: string[];
    bosses: string[];
    battleSeed: number | null;
    battle: CardBattleState | null;
    reward: string[];
    shop: RuneOffer[];
    lastBattle: { encounter: string; won: boolean; turns: number; actions: number; remainingHp: number } | null;
}
export interface RuneCampaignSave {
    schema: 1;
    signature: string;
    seed: number;
    archetype: RuneArchetype;
    commands: RuneCommand[];
    state: RuneCampaignState;
}
export interface RuneCampaign {
    snapshot(): RuneCampaignState;
    map(): RuneMap;
    battleCard(instance: number): BattleCard;
    battleIntent(): BattleEffect[];
    dispatch(command: RuneCommand): RuneCampaignState;
    save(): RuneCampaignSave;
}

const MAX_COMMANDS = 32768;
const RULES_REVISION = 'rune-campaign-1';
const owned = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function requireRun(condition: unknown, message: string): asserts condition {
    if (!condition) throw new Error('Rune campaign: ' + message);
}

function exact(value: unknown, keys: string[], message: string): asserts value is Record<string, unknown> {
    requireRun(value !== null && typeof value === 'object' && !Array.isArray(value), message);
    requireRun(
        Object.keys(value).length === keys.length &&
            keys.every((key) => Object.prototype.hasOwnProperty.call(value, key)),
        message,
    );
}
function integer(value: unknown, low: number, high: number, message: string): number {
    requireRun(typeof value === 'number' && Number.isInteger(value) && value >= low && value <= high, message);
    return value;
}
function id(value: unknown, message: string): string {
    requireRun(typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value), message);
    return value;
}
function same(expected: unknown, actual: unknown): boolean {
    if (expected === null || typeof expected !== 'object') return expected === actual;
    if (actual === null || typeof actual !== 'object' || Array.isArray(expected) !== Array.isArray(actual))
        return false;
    if (Array.isArray(expected) && Array.isArray(actual) && expected.length !== actual.length) return false;
    const a = expected as Record<string, unknown>,
        b = actual as Record<string, unknown>;
    const keys = Object.keys(a);
    return (
        Object.keys(b).length === keys.length &&
        keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && same(a[key], b[key]))
    );
}
function copyBattleAction(input: unknown): BattleAction {
    requireRun(input !== null && typeof input === 'object', 'invalid battle command');
    const kind = (input as { kind?: unknown }).kind;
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
function copyCommand(input: unknown): RuneCommand {
    requireRun(input !== null && typeof input === 'object', 'invalid command');
    const kind = (input as { kind?: unknown }).kind;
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
function nodeSeed(seed: number, node: string, domain: string): number {
    let hash = (seed ^ 0x811c9dc5) >>> 0;
    for (const c of domain + ':' + node) hash = Math.imul(hash ^ c.charCodeAt(0), 0x01000193) >>> 0;
    return hash || 1;
}
function choices(seed: number, pool: string[], count: number): string[] {
    const r = createSeededRandom(seed),
        list = [...pool];
    for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(r.next() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
    }
    return list.slice(0, count);
}

export function createRuneCampaign(seed: number, archetype: RuneArchetype, saved?: unknown): RuneCampaign {
    // Both helpers validate seed and archetype; keep immutable owned content and map.
    const map = createRuneMap(seed);
    const hero = createRuneHero(archetype);
    const content = getRuneContent();
    const signature = JSON.stringify({ rules: RULES_REVISION, content });
    const nodes = new Map(map.nodes.map((node) => [node.id, node]));
    const cardIds = content.cards.map((card) => card.id);
    const byCard = new Map(content.cards.map((card) => [card.id, card]));
    const history: RuneCommand[] = [];
    let active: CardBattle | null = null;
    let state: RuneCampaignState = {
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
    function current(next: RuneCampaignState): RuneNode {
        const node = next.current === null ? undefined : nodes.get(next.current);
        requireRun(node, 'no current node');
        return node;
    }
    function finishNode(next: RuneCampaignState): void {
        const node = current(next);
        requireRun(!next.completed.includes(node.id), 'node already completed');
        next.completed.push(node.id);
        next.battleSeed = null;
        next.battle = null;
        next.reward = [];
        next.shop = [];
        if (node.next.length === 0) {
            // Only the final boss may close a successful campaign.
            requireRun(
                node.kind === 'boss' && node.id === map.exit && next.bosses.length === 3 && next.hero.hp > 0,
                'invalid campaign exit',
            );
            next.phase = 'victory';
            next.available = [];
        } else {
            next.phase = 'route';
            next.available = [...node.next];
        }
    }
    function enter(next: RuneCampaignState, node: RuneNode): CardBattle | null {
        next.current = node.id;
        next.visited.push(node.id);
        next.available = [];
        switch (node.kind) {
            case 'battle':
            case 'boss': {
                const seed2 = nodeSeed(seed, node.id, 'battle');
                const b = createRuneEncounter(next.hero, node.encounter!, seed2).battle;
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
                    const info = byCard.get(card)!;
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
    function dispatch(commandInput: RuneCommand): RuneCampaignState {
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
                requireRun(
                    next.phase === 'battle' && active && next.battle && next.battleSeed !== null,
                    'no active battle',
                );
                const node = current(next);
                // Validate the outer phase and node before invoking the inner atomic dispatcher.
                requireRun(node.kind === 'battle' || node.kind === 'boss', 'invalid battle node');
                const result = active.dispatch(command.action);
                next.hero.hp = result.player.hp;
                next.battle = result;
                if (result.phase !== 'player') {
                    const won = result.phase === 'victory';
                    next.lastBattle = {
                        encounter: node.encounter!,
                        won,
                        turns: result.turn,
                        actions: result.revision,
                        remainingHp: result.player.hp,
                    };
                    nextActive = null;
                    if (!won) {
                        next.phase = 'defeat';
                        next.available = [];
                    } else {
                        next.hero.gold = Math.min(
                            9999,
                            next.hero.gold + (node.kind === 'boss' ? 24 + 8 * node.chapter : 10 + 3 * node.chapter),
                        );
                        if (node.kind === 'boss') next.bosses.push(node.encounter!);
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
                next.hero = applyRuneEvent(next.hero, node.encounter, command.choice);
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
        requireRun(
            saved.schema === 1 && saved.signature === signature && saved.seed === seed && saved.archetype === archetype,
            'save identity mismatch',
        );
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
