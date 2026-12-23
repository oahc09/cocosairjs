# 卡牌战斗确定性配方

`tools/recipes/card-battle.ts` 是可选 TypeScript 游戏规则配方，复用 `board-state.ts` 中的 `createSeededRandom`。不进入默认 Cocos AIR 运行时或 npm SDK，不创建第二个引擎；调用方负责将状态映射到 SDK 原生 UI、音频、动画、输入与存档服务。

## 最小接口

```ts
import { createCardBattle } from './tools/recipes/card-battle';

const config = {
  id: 'rune-battle-v1',
  playerHp: 30,
  enemyHp: 20,
  energyPerTurn: 3,
  drawPerTurn: 2,
  maxHand: 5,
  cards: [
    { id: 'strike', cost: 1, effects: [{ kind: 'damage' as const, amount: 6 }] },
    { id: 'guard', cost: 1, effects: [{ kind: 'block' as const, amount: 5 }] },
  ],
  deck: ['strike', 'guard', 'strike'],
  enemyIntents: [[{ kind: 'damage' as const, amount: 3 }]],
};
const seed = 42;
const battle = createCardBattle(config, seed);
const state = battle.snapshot();
const strike = state.hand.find((instance) => battle.card(instance).id === 'strike');
if (strike !== undefined) {
  battle.dispatch({ kind: 'play', revision: state.revision, card: strike, target: 'enemy' });
}
const save = battle.save(); // JSON-compatible, versioned, exact state + command history
const resumed = createCardBattle(config, seed, JSON.parse(JSON.stringify(save)));
```

## 规则合同

- 单玩家、单敌人；整数 HP、护盾、中毒、能量。卡定义 ID 稳定，牌库中的每张实体以位置索引标识；同名卡也有不同实体 ID。抽牌、手牌和弃牌始终保守每张实体。
- 牌库和意图以 seed 确定；卡定义的声明顺序不是配置语义，初始牌库顺序、效果顺序、意图顺序是语义。洗牌使用已有随机算法。空牌库只在需要抽牌时对弃牌洗牌；手牌达到上限停止抽取；一张牌的效果处理完才加入弃牌，因此不能在自己的抽牌效果中立即抽回。
- 效果按配置顺序执行：damage 先扣对方护盾，再扣 HP；block/heal/energy/draw 对自己，poison 对方。含 damage/poison 的牌声明 enemy 目标，其余声明 self，错误目标拒绝。敌方意图允许 damage、block、heal、poison。HP/护盾/能量采用明确上限，中毒在该角色回合开始时扣 HP 并减一，不消耗护盾。回合开始清除本方上回合护盾。胜负终局停止后续效果与所有命令。
- `revision` 是乐观命令序号：调用方携带从 snapshot 读出的 revision。重复、过期、未知实体、非法目标和不足能量的动作整条拒绝，不改变状态、随机数或历史。调用方通过新的 snapshot 获取当前可操作数据；不能使用旧 UI 回调重复结算。
- 存档验证重跑初始 seed + 完全相同的规范化配置 + 经过校验的实际命令序列，并比对完整状态。损坏的 RNG、实体分配、数值或命令不能通过。它是确定性和完整性诊断，不是密码学签名、反作弊或磁盘原子写入。合法的不同历史不是篡改判定依据。保存格式 schema 1，当前每战最多 4096 条命令；配方不会无限推进一场无法终止的战斗。

可选的 `playerInitialHp` 单独指定入场健康值（1 至 `playerHp` 上限），用于战役间保留伤势；不传时保持原始配置序列化和旧存档规则。

## 运行验证

`node --test tools/verify/card-battle-recipe.test.cjs` 会使用项目已安装 TypeScript 严格编译两个真实 recipe 文件到独立临时目录，执行 Node 规则测试并清理临时目录。包括非法输入保持状态不变、抽牌/弃牌、手牌上限、毒/盾/恢复、终局、保存恢复、100 固定种子战斗与途中逐步重放。

此配方只覆盖原计划 P01/G02 的一部分，不能把 100 个规则战斗当成 100 局完整发行产品。符文远征仍需完整卡牌组合、多个敌人和 Boss、事件/章节/路线、真实 SDK 可玩界面及音频、真实宿主存档、人工通关和产品验收。
