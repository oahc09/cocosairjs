/** Optional deterministic, engine-free, single-enemy turn battle recipe.
 * No wall clock, rendering, storage, network, or implicit global randomness.
 */
import { createSeededRandom } from './board-state';

export type BattleEffectKind = 'damage' | 'block' | 'heal' | 'poison' | 'draw' | 'energy';
export type BattleEffect = { kind: BattleEffectKind; amount: number };
export type BattleCard = { id: string; cost: number; effects: readonly BattleEffect[] };
export interface CardBattleConfig {
    id: string;
    playerHp: number;
    playerInitialHp?: number;
    enemyHp: number;
    energyPerTurn: number;
    drawPerTurn: number;
    maxHand: number;
    cards: readonly BattleCard[];
    deck: readonly string[];
    enemyIntents: readonly (readonly BattleEffect[])[];
}
export type BattleAction =
    { kind: 'play'; revision: number; card: number; target: 'self' | 'enemy' } | { kind: 'endTurn'; revision: number };
export type Combatant = { hp: number; block: number; poison: number };
export interface CardBattleState {
    revision: number;
    turn: number;
    phase: 'player' | 'victory' | 'defeat';
    player: Combatant;
    enemy: Combatant;
    energy: number;
    intent: number;
    rng: number;
    hand: number[];
    draw: number[];
    discard: number[];
}
export interface CardBattleSave {
    schema: 1;
    configuration: string;
    seed: number;
    actions: BattleAction[];
    state: CardBattleState;
}
export interface CardBattle {
    snapshot(): CardBattleState;
    card(instance: number): BattleCard;
    intent(): BattleEffect[];
    dispatch(action: BattleAction): CardBattleState;
    save(): CardBattleSave;
}

const LIMIT = 999;
const MAX_ACTIONS = 4096;
const KINDS = new Set<BattleEffectKind>(['damage', 'block', 'heal', 'poison', 'draw', 'energy']);

function requireRule(condition: unknown, message: string): asserts condition {
    if (!condition) throw new Error('Card battle: ' + message);
}

function integer(value: unknown, min: number, max: number, label: string): number {
    requireRule(typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max, label);
    return value;
}

function id(value: unknown, label: string): string {
    requireRule(typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value), label);
    return value;
}

function record(value: unknown, keys: string[], label: string): asserts value is Record<string, unknown> {
    requireRule(value !== null && typeof value === 'object' && !Array.isArray(value), label);
    const own = Object.keys(value);
    requireRule(
        own.length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(value, key)),
        label,
    );
}

function array(value: unknown, min: number, max: number, label: string): unknown[] {
    requireRule(Array.isArray(value) && value.length >= min && value.length <= max, label);
    // Reject sparse arrays instead of letting Array.map skip an unvalidated entry.
    requireRule(
        Array.from({ length: value.length }, (_, i) => i).every((i) => Object.prototype.hasOwnProperty.call(value, i)),
        label,
    );
    return value;
}

function effects(value: unknown, enemy: boolean): BattleEffect[] {
    return array(value, 1, 8, 'effects must contain 1–8 entries').map((effect) => {
        record(effect, ['kind', 'amount'], 'invalid effect');
        const kind = effect.kind as BattleEffectKind;
        requireRule(KINDS.has(kind) && (!enemy || (kind !== 'draw' && kind !== 'energy')), 'unsupported effect');
        return { kind, amount: integer(effect.amount, 1, kind === 'draw' ? 128 : LIMIT, 'invalid effect amount') };
    });
}

/** Return a fully copied and validated canonical configuration. Deck order and intent
 * order are semantic, card-definition declaration order is not.
 */
function normalize(input: CardBattleConfig): CardBattleConfig {
    const initialHpProvided = input != null && Object.prototype.hasOwnProperty.call(input, 'playerInitialHp');
    const keys = [
        'id',
        'playerHp',
        'enemyHp',
        'energyPerTurn',
        'drawPerTurn',
        'maxHand',
        'cards',
        'deck',
        'enemyIntents',
    ];
    if (initialHpProvided) keys.push('playerInitialHp');
    record(input, keys, 'invalid configuration');
    const cards = array(input.cards, 1, 128, 'invalid cards')
        .map((card) => {
            record(card, ['id', 'cost', 'effects'], 'invalid card');
            return {
                id: id(card.id, 'invalid card id'),
                cost: integer(card.cost, 0, 99, 'invalid cost'),
                effects: effects(card.effects, false),
            };
        })
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const ids = new Set(cards.map((card) => card.id));
    requireRule(ids.size === cards.length, 'duplicate card id');
    const deck = array(input.deck, 1, 128, 'invalid deck').map((value) => {
        const key = id(value, 'invalid deck card');
        requireRule(ids.has(key), 'unknown deck card: ' + key);
        return key;
    });
    return {
        id: id(input.id, 'invalid configuration id'),
        playerHp: integer(input.playerHp, 1, LIMIT, 'invalid player hp'),
        ...(initialHpProvided
            ? { playerInitialHp: integer(input.playerInitialHp, 1, input.playerHp, 'invalid initial player hp') }
            : {}),
        enemyHp: integer(input.enemyHp, 1, LIMIT, 'invalid enemy hp'),
        energyPerTurn: integer(input.energyPerTurn, 0, 99, 'invalid turn energy'),
        drawPerTurn: integer(input.drawPerTurn, 1, 16, 'invalid turn draw'),
        maxHand: integer(input.maxHand, 1, 16, 'invalid hand cap'),
        cards,
        deck,
        enemyIntents: array(input.enemyIntents, 1, 32, 'invalid enemy intents').map((intent) => effects(intent, true)),
    };
}

function cloneState(state: CardBattleState): CardBattleState {
    return {
        ...state,
        player: { ...state.player },
        enemy: { ...state.enemy },
        hand: [...state.hand],
        draw: [...state.draw],
        discard: [...state.discard],
    };
}

function copyAction(action: unknown): BattleAction {
    requireRule(action !== null && typeof action === 'object', 'invalid action');
    const kind = (action as { kind?: unknown }).kind;
    if (kind === 'play') {
        record(action, ['kind', 'revision', 'card', 'target'], 'invalid play action');
        requireRule(action.target === 'self' || action.target === 'enemy', 'invalid target');
        return {
            kind,
            revision: integer(action.revision, 0, MAX_ACTIONS, 'invalid revision'),
            card: integer(action.card, 0, 127, 'invalid card instance'),
            target: action.target,
        };
    }
    requireRule(kind === 'endTurn', 'unsupported action');
    record(action, ['kind', 'revision'], 'invalid end turn');
    return { kind, revision: integer(action.revision, 0, MAX_ACTIONS, 'invalid revision') };
}

function sameJson(expected: unknown, actual: unknown): boolean {
    if (expected === null || typeof expected !== 'object') return expected === actual;
    if (actual === null || typeof actual !== 'object' || Array.isArray(actual) !== Array.isArray(expected))
        return false;
    if (Array.isArray(expected) && Array.isArray(actual) && expected.length !== actual.length) return false;
    const a = expected as Record<string, unknown>;
    const b = actual as Record<string, unknown>;
    const keys = Object.keys(a);
    return (
        Object.keys(b).length === keys.length &&
        keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && sameJson(a[key], b[key]))
    );
}

/** Configure a deterministic battle; revision is an optimistic command fence. Reuse
 * a command only against the exact revision that produced it. Failed commands do
 * not change state, history or the RNG. All public results are owned copies.
 */
export function createCardBattle(input: CardBattleConfig, seed: number, saved?: unknown): CardBattle {
    const config = normalize(input);
    const signature = JSON.stringify(config);
    const cards = new Map(config.cards.map((card) => [card.id, card]));
    const history: BattleAction[] = [];
    const initialRandom = createSeededRandom(seed);
    type Random = ReturnType<typeof createSeededRandom>;
    function shuffle(values: number[], random: Random): void {
        for (let i = values.length - 1; i > 0; i--) {
            const j = Math.floor(random.next() * (i + 1));
            [values[i], values[j]] = [values[j], values[i]];
        }
    }
    function drawCards(state: CardBattleState, count: number, random: Random): void {
        for (let i = 0; i < count && state.hand.length < config.maxHand; i++) {
            if (!state.draw.length) {
                if (!state.discard.length) break;
                state.draw = state.discard.splice(0);
                shuffle(state.draw, random);
            }
            state.hand.push(state.draw.pop()!);
        }
    }
    function selectIntent(random: Random): number {
        return Math.floor(random.next() * config.enemyIntents.length);
    }

    let state: CardBattleState = {
        revision: 0,
        turn: 1,
        phase: 'player',
        player: { hp: config.playerInitialHp ?? config.playerHp, block: 0, poison: 0 },
        enemy: { hp: config.enemyHp, block: 0, poison: 0 },
        energy: config.energyPerTurn,
        intent: 0,
        rng: seed,
        hand: [],
        draw: config.deck.map((_, i) => i),
        discard: [],
    };
    shuffle(state.draw, initialRandom);
    drawCards(state, config.drawPerTurn, initialRandom);
    state.intent = selectIntent(initialRandom);
    state.rng = initialRandom.snapshot();

    function settle(next: CardBattleState): boolean {
        if (next.enemy.hp === 0) next.phase = 'victory';
        else if (next.player.hp === 0) next.phase = 'defeat';
        return next.phase !== 'player';
    }
    function tickPoison(target: Combatant): void {
        if (!target.poison) return;
        target.hp = Math.max(0, target.hp - target.poison);
        target.poison--;
    }
    function execute(next: CardBattleState, list: readonly BattleEffect[], isEnemy: boolean, random: Random): void {
        const self = isEnemy ? next.enemy : next.player;
        const other = isEnemy ? next.player : next.enemy;
        for (const effect of list) {
            const amount = effect.amount;
            switch (effect.kind) {
                case 'damage': {
                    const blocked = Math.min(other.block, amount);
                    other.block -= blocked;
                    other.hp = Math.max(0, other.hp - (amount - blocked));
                    break;
                }
                case 'block':
                    self.block = Math.min(LIMIT, self.block + amount);
                    break;
                case 'heal':
                    self.hp = Math.min(isEnemy ? config.enemyHp : config.playerHp, self.hp + amount);
                    break;
                case 'poison':
                    other.poison = Math.min(LIMIT, other.poison + amount);
                    break;
                case 'draw':
                    drawCards(next, amount, random);
                    break;
                case 'energy':
                    next.energy = Math.min(99, next.energy + amount);
                    break;
            }
            if (settle(next)) break;
        }
    }
    function getCard(instance: number): BattleCard {
        integer(instance, 0, config.deck.length - 1, 'unknown card instance');
        return cards.get(config.deck[instance])!;
    }
    function dispatch(actionInput: BattleAction): CardBattleState {
        const action = copyAction(actionInput);
        requireRule(state.phase === 'player', 'battle is terminal');
        requireRule(action.revision === state.revision, 'stale/duplicate command revision');
        requireRule(state.revision < MAX_ACTIONS, 'battle action budget exhausted');
        const next = cloneState(state);
        const random = createSeededRandom(next.rng);
        if (action.kind === 'play') {
            const index = next.hand.indexOf(action.card);
            requireRule(index >= 0, 'card not in hand');
            const card = getCard(action.card);
            const target = card.effects.some((e) => e.kind === 'damage' || e.kind === 'poison') ? 'enemy' : 'self';
            requireRule(action.target === target, 'wrong card target');
            requireRule(next.energy >= card.cost, 'insufficient energy');
            next.energy -= card.cost;
            next.hand.splice(index, 1);
            // The played instance is not in the discard pile until its own effects
            // finish. Draw effects cannot immediately draw this same card.
            execute(next, card.effects, false, random);
            next.discard.push(action.card);
        } else {
            next.discard.push(...next.hand.splice(0));
            next.enemy.block = 0;
            tickPoison(next.enemy);
            if (!settle(next)) execute(next, config.enemyIntents[next.intent], true, random);
            if (!settle(next)) {
                next.player.block = 0;
                tickPoison(next.player);
                if (!settle(next)) {
                    next.turn++;
                    next.energy = config.energyPerTurn;
                    drawCards(next, config.drawPerTurn, random);
                    next.intent = selectIntent(random);
                }
            }
        }
        next.revision++;
        next.rng = random.snapshot();
        // Commit once, after all validation and resolution. No external callback
        // is invoked during the transition.
        state = next;
        history.push(action);
        return cloneState(state);
    }
    if (saved !== undefined) {
        record(saved, ['schema', 'configuration', 'seed', 'actions', 'state'], 'invalid save shape');
        requireRule(
            saved.schema === 1 && saved.configuration === signature && saved.seed === seed,
            'save configuration/seed mismatch',
        );
        for (const action of array(saved.actions, 0, MAX_ACTIONS, 'invalid action history'))
            dispatch(copyAction(action));
        requireRule(sameJson(state, saved.state), 'save state disagrees with replay');
    }
    return {
        snapshot: () => cloneState(state),
        card: (instance) => {
            const card = getCard(instance);
            return { ...card, effects: card.effects.map((effect) => ({ ...effect })) };
        },
        intent: () => config.enemyIntents[state.intent].map((effect) => ({ ...effect })),
        dispatch,
        save: () => ({
            schema: 1,
            configuration: signature,
            seed,
            actions: history.map(copyAction),
            state: cloneState(state),
        }),
    };
}
