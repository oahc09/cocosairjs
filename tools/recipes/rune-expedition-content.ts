/** Original, optional "Rune Expedition" data and deterministic chapter map.
 * Uses the engine-free battle recipe. Rendering and campaign transaction
 * ownership are separate; this module does not ship a game or claim balance.
 */
import { createSeededRandom } from './board-state';
import {
    createCardBattle,
    type BattleCard,
    type BattleEffect,
    type BattleEffectKind,
    type CardBattleConfig,
} from './card-battle';

export type LocalizedName = { zh: string; en: string };
export type CardRole = 'assault' | 'warden' | 'alchemist' | 'utility';
export interface RuneCard extends BattleCard {
    name: LocalizedName;
    role: CardRole;
    rarity: 'common' | 'rare';
}
export interface RuneEnemy {
    id: string;
    name: LocalizedName;
    chapter: number;
    boss: boolean;
    hp: number;
    intents: readonly (readonly BattleEffect[])[];
}
export interface RuneHero {
    hp: number;
    maxHp: number;
    gold: number;
    deck: string[];
}
export type EventEffect = { kind: 'hp' | 'maxHp' | 'gold'; amount: number } | { kind: 'add' | 'remove'; card: string };
export interface RuneEventChoice {
    id: string;
    name: LocalizedName;
    effects: readonly EventEffect[];
}
export interface RuneEvent {
    id: string;
    name: LocalizedName;
    chapter: number;
    choices: readonly RuneEventChoice[];
}
export type RuneNodeKind = 'battle' | 'event' | 'shop' | 'rest' | 'boss';
export interface RuneNode {
    id: string;
    chapter: number;
    layer: number;
    lane: number;
    kind: RuneNodeKind;
    encounter?: string;
    next: string[];
}
export interface RuneMap {
    seed: number;
    entry: string;
    exit: string;
    nodes: RuneNode[];
}

const name = (zh: string, en: string): LocalizedName => ({ zh, en });
const fx = (kind: BattleEffectKind, amount: number): BattleEffect => ({ kind, amount });
const damage = (n: number) => fx('damage', n);
const block = (n: number) => fx('block', n);
const heal = (n: number) => fx('heal', n);
const poison = (n: number) => fx('poison', n);
const draw = (n: number) => fx('draw', n);
const energy = (n: number) => fx('energy', n);
const card = (
    id: string,
    zh: string,
    en: string,
    role: CardRole,
    cost: number,
    effects: BattleEffect[],
    rarity: RuneCard['rarity'] = 'common',
): RuneCard => ({
    id,
    name: name(zh, en),
    role,
    rarity,
    cost,
    effects,
});
const CARDS: RuneCard[] = [
    // Assault: burst, multi-hit, tempo, sustain, attack/guard.
    card('strike', '符刃', 'Rune Strike', 'assault', 1, [damage(7)]),
    card('double-cut', '交错双斩', 'Cross Cut', 'assault', 1, [damage(4), damage(4)]),
    card('heavy-rune', '破阵重锤', 'Siege Rune', 'assault', 2, [damage(16)]),
    card('quick-cut', '疾影', 'Quick Cut', 'assault', 0, [damage(3)]),
    card('riposte', '反击阵', 'Riposte', 'assault', 1, [block(4), damage(5)]),
    card('blood-edge', '汲光刃', 'Light Leech', 'assault', 2, [damage(12), heal(3)], 'rare'),
    card('mark-shot', '破势箭', 'Marked Shot', 'assault', 1, [damage(5), poison(2)]),
    card('advance', '进击步', 'Advance', 'assault', 1, [damage(6), draw(1)]),
    card('thunder', '裂空雷', 'Rift Thunder', 'assault', 3, [damage(24), draw(2)], 'rare'),
    card('momentum', '连势', 'Momentum', 'assault', 2, [damage(8), damage(6), energy(1)], 'rare'),
    // Warden: prevention, self-sustain, draw/energy on defense.
    card('guard', '护符', 'Rune Guard', 'warden', 1, [block(8)]),
    card('citadel', '壁垒', 'Citadel', 'warden', 2, [block(18)]),
    card('buckler', '臂盾', 'Buckler', 'warden', 0, [block(3)]),
    card('ward-heal', '回生结界', 'Vital Ward', 'warden', 1, [block(4), heal(3)]),
    card('focus-guard', '凝神守势', 'Focused Guard', 'warden', 1, [block(5), draw(1)]),
    card('reserve-ward', '储能阵', 'Reserve Ward', 'warden', 2, [block(12), energy(1)]),
    card('thorns', '荆棘符', 'Thorn Rune', 'warden', 1, [block(5), poison(2)]),
    card('bastion', '不动堡垒', 'Bastion', 'warden', 3, [block(24), heal(4)], 'rare'),
    card('shield-bash', '盾锋', 'Shield Bash', 'warden', 2, [block(9), damage(9)]),
    card('watchful', '巡守', 'Watchful', 'warden', 2, [block(10), draw(2)], 'rare'),
    // Alchemist: delayed damage and hybrid control, not identical poison renames.
    card('venom', '蚀印', 'Corrosive Sigil', 'alchemist', 1, [poison(4)]),
    card('toxic-dart', '毒针', 'Toxic Dart', 'alchemist', 0, [poison(1), damage(1)]),
    card('miasma', '腐雾', 'Miasma', 'alchemist', 2, [poison(8)], 'rare'),
    card('glass-vial', '碎瓶', 'Shatter Flask', 'alchemist', 1, [damage(4), poison(3)]),
    card('antidote', '清露', 'Clear Dew', 'alchemist', 1, [heal(4), draw(1)]),
    card('venom-ward', '蚀盾', 'Venom Ward', 'alchemist', 1, [poison(3), block(4)]),
    card('spore-surge', '孢子涌', 'Spore Surge', 'alchemist', 2, [poison(5), energy(1), draw(1)], 'rare'),
    card('acid-rain', '酸雨', 'Acid Rain', 'alchemist', 3, [damage(10), poison(11)], 'rare'),
    card('distill', '蒸馏', 'Distill', 'alchemist', 1, [poison(2), draw(2)]),
    card('green-flame', '翠焰', 'Verdant Flame', 'alchemist', 2, [poison(5), damage(6), heal(2)]),
    // Utility: draw, action economy and situational mixed effects.
    card('insight', '洞见', 'Insight', 'utility', 1, [draw(2)]),
    card('surge', '汇能', 'Surge', 'utility', 0, [energy(1)]),
    card('mend', '修复', 'Mend', 'utility', 1, [heal(5)]),
    card('study', '研读', 'Study', 'utility', 2, [draw(4)], 'rare'),
    card('meditate', '冥想', 'Meditate', 'utility', 1, [energy(2), block(2)]),
    card('spark', '启明', 'Spark', 'utility', 0, [draw(1)]),
    card('fountain', '源泉', 'Fountain', 'utility', 2, [heal(8), energy(1)]),
    card('tradecraft', '织符术', 'Runecraft', 'utility', 1, [draw(1), energy(1)]),
    card('sanctuary', '庇护', 'Sanctuary', 'utility', 2, [heal(6), block(8), draw(1)], 'rare'),
    card('revelation', '启示', 'Revelation', 'utility', 3, [energy(2), draw(3), heal(3)], 'rare'),
];
const enemy = (
    id: string,
    zh: string,
    en: string,
    chapter: number,
    hp: number,
    intents: BattleEffect[][],
    boss = false,
): RuneEnemy => ({
    id,
    name: name(zh, en),
    chapter,
    hp,
    intents,
    boss,
});
const ENEMIES: RuneEnemy[] = [
    enemy('dust-rat', '砂鼠', 'Dust Rat', 1, 24, [[damage(5)], [damage(3), poison(1)]]),
    enemy('moss-golem', '苔石偶', 'Moss Golem', 1, 35, [[block(6)], [damage(8)]]),
    enemy('cinder-moth', '烬翼蛾', 'Cinder Moth', 1, 27, [[damage(4), damage(4)], [poison(3)]]),
    enemy('reed-thief', '芦影盗', 'Reed Thief', 1, 32, [
        [damage(6), block(4)],
        [heal(4), damage(3)],
    ]),
    enemy(
        'gate-keeper',
        '断门守卫',
        'Broken Gatekeeper',
        1,
        68,
        [[damage(11)], [block(9), poison(2)], [damage(5), damage(5)]],
        true,
    ),
    enemy('frost-archer', '霜弩手', 'Frost Archer', 2, 43, [[damage(10)], [block(5), damage(5)]]),
    enemy('glass-hound', '镜犬', 'Glass Hound', 2, 41, [
        [damage(5), damage(5)],
        [poison(4), damage(3)],
    ]),
    enemy('mirror-warden', '镜阵卫', 'Mirror Warden', 2, 55, [[block(12)], [damage(13)], [heal(5), block(5)]]),
    enemy('hollow-mage', '空心法师', 'Hollow Mage', 2, 47, [[poison(6)], [damage(8), poison(2)], [heal(6)]]),
    enemy(
        'shard-queen',
        '碎镜女王',
        'Shard Queen',
        2,
        98,
        [[damage(15)], [damage(7), damage(7)], [block(12), poison(5)], [heal(7), damage(7)]],
        true,
    ),
    enemy('void-hornet', '虚空蜂', 'Void Hornet', 3, 57, [
        [poison(6), damage(7)],
        [damage(6), damage(6)],
    ]),
    enemy('iron-titan', '铁纹巨人', 'Iron Titan', 3, 73, [[block(16)], [damage(18)], [damage(9), block(6)]]),
    enemy('rune-eater', '噬符兽', 'Rune Eater', 3, 65, [[damage(12), heal(4)], [poison(7)], [damage(7), damage(7)]]),
    enemy('echo-priest', '回声祭司', 'Echo Priest', 3, 68, [
        [heal(9), block(6)],
        [damage(15), poison(2)],
    ]),
    enemy(
        'hollow-star',
        '空星之主',
        'Hollow Star',
        3,
        120,
        [[damage(18)], [damage(8), damage(8)], [block(12), poison(6)], [heal(7), damage(10)]],
        true,
    ),
];
const edit = (kind: 'hp' | 'maxHp' | 'gold', amount: number): EventEffect => ({ kind, amount });
const add = (card: string): EventEffect => ({ kind: 'add', card });
const remove = (card: string): EventEffect => ({ kind: 'remove', card });
const choice = (id: string, zh: string, en: string, ...effects: EventEffect[]): RuneEventChoice => ({
    id,
    name: name(zh, en),
    effects,
});
const encounterEvent = (
    id: string,
    zh: string,
    en: string,
    chapter: number,
    ...choices: RuneEventChoice[]
): RuneEvent => ({ id, name: name(zh, en), chapter, choices: [...choices, choice('leave', '离开', 'Leave')] });
const EVENTS: RuneEvent[] = [
    encounterEvent(
        'dry-well',
        '干涸井',
        'Dry Well',
        1,
        choice('drink', '喝下残水', 'Drink', edit('hp', 8)),
        choice('sell', '出售水晶', 'Sell crystal', edit('gold', 14)),
    ),
    encounterEvent(
        'rune-anvil',
        '旧符砧',
        'Rune Anvil',
        1,
        choice('forge', '花费12金币铸刃', 'Forge for 12', edit('gold', -12), add('heavy-rune')),
        choice('salvage', '拆取铜料', 'Salvage', edit('gold', 9)),
    ),
    encounterEvent(
        'lost-cart',
        '失落货车',
        'Lost Cart',
        1,
        choice('scavenge', '承受4点伤害寻宝', 'Scavenge, lose 4 HP', edit('hp', -4), edit('gold', 28)),
        choice('supplies', '取回药草', 'Take herbs', edit('hp', 5)),
    ),
    encounterEvent(
        'reed-oracle',
        '芦苇神谕',
        'Reed Oracle',
        1,
        choice('study', '接受洞见', 'Accept insight', add('insight')),
        choice('sacrifice', '献出5金币换生命上限', 'Offer 5 gold', edit('gold', -5), edit('maxHp', 4), edit('hp', 4)),
    ),
    encounterEvent(
        'tattered-scroll',
        '破旧卷轴',
        'Tattered Scroll',
        1,
        choice('purge', '移除一张符刃', 'Remove Rune Strike', remove('strike')),
        choice('read', '研读并获得疾影', 'Read', add('quick-cut')),
    ),
    encounterEvent(
        'mirror-pool',
        '镜湖',
        'Mirror Pool',
        2,
        choice('reflect', '以3生命换镜阵牌', 'Trade 3 HP', edit('hp', -3), add('shield-bash')),
        choice('rest', '静坐回复', 'Rest', edit('hp', 10)),
    ),
    encounterEvent(
        'frozen-purse',
        '冰封钱囊',
        'Frozen Purse',
        2,
        choice('break', '敲碎冰层受伤', 'Break ice', edit('hp', -6), edit('gold', 35)),
        choice('warm', '用符火交换金币', 'Warm rune', edit('gold', 12)),
    ),
    encounterEvent(
        'glass-merchant',
        '玻璃商队',
        'Glass Merchant',
        2,
        choice('vial', '花18金币购碎瓶', 'Buy flask', edit('gold', -18), add('glass-vial')),
        choice('trade', '卖出一张护符', 'Sell guard', remove('guard'), edit('gold', 21)),
    ),
    encounterEvent(
        'snow-altar',
        '雪祭坛',
        'Snow Altar',
        2,
        choice('vow', '5点生命换上限', 'Trade health', edit('hp', -5), edit('maxHp', 7)),
        choice('bless', '祝福', 'Bless', add('ward-heal'), edit('hp', 3)),
    ),
    encounterEvent(
        'frost-journal',
        '霜纹手札',
        'Frost Journal',
        2,
        choice('study', '专注储能', 'Study energy', add('reserve-ward')),
        choice('erase', '抹去一张洞见', 'Erase Insight', remove('insight'), edit('gold', 15)),
    ),
    encounterEvent(
        'void-contract',
        '虚空契约',
        'Void Contract',
        3,
        choice('sign', '10点生命换罕见雷符', 'Sign, lose 10 HP', edit('hp', -10), add('thunder')),
        choice('refuse', '拒绝，取回护盾符', 'Refuse', add('buckler')),
    ),
    encounterEvent(
        'iron-forge',
        '铁纹炉',
        'Iron Forge',
        3,
        choice('forge', '25金币作壁垒', 'Forge, 25 gold', edit('gold', -25), add('bastion')),
        choice('recycle', '回收矿石', 'Recycle', edit('gold', 20)),
    ),
    encounterEvent(
        'star-echo',
        '星之回声',
        'Star Echo',
        3,
        choice('listen', '接受启示', 'Listen', add('revelation')),
        choice('gift', '星辉疗伤', 'Accept healing', edit('hp', 14)),
    ),
    encounterEvent(
        'verdant-core',
        '翠焰核心',
        'Verdant Core',
        3,
        choice('absorb', '牺牲8血吸收翠焰', 'Absorb, lose 8 HP', edit('hp', -8), add('green-flame')),
        choice('seal', '封印获得生命上限', 'Seal', edit('maxHp', 5), edit('hp', 5)),
    ),
    encounterEvent(
        'last-camp',
        '最终营火',
        'Last Camp',
        3,
        choice('prepare', '购买庇护符', 'Buy sanctuary', edit('gold', -20), add('sanctuary')),
        choice('recover', '休整并得金币', 'Recover', edit('hp', 12), edit('gold', 6)),
    ),
];

const byCard = new Map(CARDS.map((c) => [c.id, c]));
const byEnemy = new Map(ENEMIES.map((e) => [e.id, e]));
const byEvent = new Map(EVENTS.map((e) => [e.id, e]));
const owned = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function requireRune(condition: unknown, message: string): asserts condition {
    if (!condition) throw new Error('Rune expedition: ' + message);
}
function number(value: unknown, low: number, high: number, message: string): number {
    requireRune(typeof value === 'number' && Number.isInteger(value) && value >= low && value <= high, message);
    return value;
}
function heroCopy(input: RuneHero): RuneHero {
    requireRune(input != null && typeof input === 'object', 'invalid hero');
    requireRune(
        Object.keys(input).length === 4 &&
            ['hp', 'maxHp', 'gold', 'deck'].every((key) => Object.prototype.hasOwnProperty.call(input, key)),
        'unknown hero fields',
    );
    const maxHp = number(input.maxHp, 1, 999, 'invalid max HP');
    const hp = number(input.hp, 1, maxHp, 'invalid living HP');
    const gold = number(input.gold, 0, 9999, 'invalid gold');
    requireRune(Array.isArray(input.deck) && input.deck.length >= 1 && input.deck.length <= 128, 'invalid deck count');
    const deck = Array.from(input.deck);
    requireRune(
        deck.every((id) => typeof id === 'string' && byCard.has(id)),
        'unknown deck card',
    );
    return { hp, maxHp, gold, deck };
}
export function getRuneContent() {
    return { cards: owned(CARDS), enemies: owned(ENEMIES), events: owned(EVENTS) };
}
export function createRuneHero(role: Exclude<CardRole, 'utility'>): RuneHero {
    const roles: Record<Exclude<CardRole, 'utility'>, string[]> = {
        assault: [
            'strike',
            'strike',
            'strike',
            'guard',
            'guard',
            'quick-cut',
            'advance',
            'mend',
            'surge',
            'heavy-rune',
        ],
        warden: [
            'strike',
            'strike',
            'guard',
            'guard',
            'guard',
            'buckler',
            'riposte',
            'ward-heal',
            'shield-bash',
            'mend',
        ],
        alchemist: [
            'strike',
            'strike',
            'guard',
            'guard',
            'venom',
            'venom',
            'glass-vial',
            'venom-ward',
            'insight',
            'surge',
        ],
    };
    requireRune(Object.prototype.hasOwnProperty.call(roles, role), 'unknown starter archetype');
    return { hp: 60, maxHp: 60, gold: 20, deck: [...roles[role]] };
}
export function createRuneEncounter(hero: RuneHero, encounter: string, seed: number) {
    const h = heroCopy(hero);
    const e = byEnemy.get(encounter);
    requireRune(e, 'unknown encounter');
    const config: CardBattleConfig = {
        id: 'rune-' + e.id,
        playerHp: h.maxHp,
        playerInitialHp: h.hp,
        enemyHp: e.hp,
        energyPerTurn: 3,
        drawPerTurn: 5,
        maxHand: 10,
        cards: CARDS.map(({ id, cost, effects }) => ({ id, cost, effects: owned(effects) })),
        deck: h.deck,
        enemyIntents: owned(e.intents),
    };
    // Expose normalized input alongside runtime for a later campaign save/replay.
    return { config, battle: createCardBattle(config, seed) };
}

/** Apply a fixed event option as one transaction to an owned hero snapshot.
 * Harmful/unaffordable/invalid deck removal is rejected, never clamped to
 * pretend a purchase succeeded. Healing/gold rewards have explicit caps.
 */
export function applyRuneEvent(hero: RuneHero, eventId: string, choiceId: string): RuneHero {
    const h = heroCopy(hero);
    const event = byEvent.get(eventId);
    requireRune(event, 'unknown event');
    const choice = event.choices.find((c) => c.id === choiceId);
    requireRune(choice, 'unknown event choice');
    for (const effect of choice.effects) {
        switch (effect.kind) {
            case 'hp':
                requireRune(h.hp + effect.amount > 0, 'event would defeat hero');
                h.hp = Math.min(h.maxHp, h.hp + effect.amount);
                break;
            case 'maxHp':
                requireRune(h.maxHp + effect.amount >= 1, 'event invalid max HP');
                h.maxHp = Math.min(999, h.maxHp + effect.amount);
                h.hp = Math.min(h.hp, h.maxHp);
                break;
            case 'gold':
                requireRune(h.gold + effect.amount >= 0, 'unaffordable event');
                h.gold = Math.min(9999, h.gold + effect.amount);
                break;
            case 'add':
                requireRune(h.deck.length < 128, 'deck full');
                h.deck.push(effect.card);
                break;
            case 'remove': {
                const index = h.deck.indexOf(effect.card);
                requireRune(index >= 0 && h.deck.length > 1, 'card unavailable for removal');
                h.deck.splice(index, 1);
                break;
            }
        }
    }
    return heroCopy(h);
}
function shuffle<T>(values: T[], random: ReturnType<typeof createSeededRandom>): T[] {
    for (let i = values.length - 1; i > 0; i--) {
        const j = Math.floor(random.next() * (i + 1));
        [values[i], values[j]] = [values[j], values[i]];
    }
    return values;
}
function nodeId(chapter: number, layer: number, lane: number) {
    return 'c' + chapter + '-l' + layer + '-' + lane;
}

/** Three directed acyclic chapters; all lanes reachable and every route
 * traverses the chapter boss. Seed changes encounter assignment and lanes.
 */
export function createRuneMap(seed: number): RuneMap {
    const random = createSeededRandom(seed);
    const nodes: RuneNode[] = [];
    for (let chapter = 1; chapter <= 3; chapter++) {
        const mobs = shuffle(
            ENEMIES.filter((e) => e.chapter === chapter && !e.boss).map((e) => e.id),
            random,
        );
        const events = shuffle(
            EVENTS.filter((e) => e.chapter === chapter).map((e) => e.id),
            random,
        );
        const boss = ENEMIES.find((e) => e.chapter === chapter && e.boss)!;
        let mobIndex = 0,
            eventIndex = 0;
        for (let layer = 0; layer <= 6; layer++) {
            const kinds: RuneNodeKind[] =
                layer === 0
                    ? ['battle']
                    : layer === 6
                      ? ['boss']
                      : layer === 1
                        ? ['battle', 'event', 'rest']
                        : layer === 2
                          ? ['event', 'battle', 'battle']
                          : layer === 3
                            ? ['shop', 'event', 'rest']
                            : layer === 4
                              ? ['battle', 'battle', 'event']
                              : ['rest', 'shop', 'battle'];
            if (kinds.length === 3) shuffle(kinds, random);
            for (let lane = 0; lane < kinds.length; lane++) {
                const kind = kinds[lane];
                let next: string[];
                if (layer === 6) next = chapter < 3 ? [nodeId(chapter + 1, 0, 0)] : [];
                else if (layer === 0) next = [0, 1, 2].map((i) => nodeId(chapter, 1, i));
                else if (layer === 5) next = [nodeId(chapter, 6, 0)];
                else
                    next = [lane, ...(lane > 0 ? [lane - 1] : []), ...(lane < 2 ? [lane + 1] : [])]
                        .sort((a, b) => a - b)
                        .map((i) => nodeId(chapter, layer + 1, i));
                const encounter =
                    kind === 'boss'
                        ? boss.id
                        : kind === 'battle'
                          ? mobs[mobIndex++ % mobs.length]
                          : kind === 'event'
                            ? events[eventIndex++ % events.length]
                            : undefined;
                nodes.push({
                    id: nodeId(chapter, layer, lane),
                    chapter,
                    layer,
                    lane,
                    kind,
                    ...(encounter ? { encounter } : {}),
                    next,
                });
            }
        }
    }
    return { seed, entry: nodeId(1, 0, 0), exit: nodeId(3, 6, 0), nodes };
}
