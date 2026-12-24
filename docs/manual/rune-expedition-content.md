# 符文远征：内容目录与章节地图

`tools/recipes/rune-expedition-content.ts` 是原创卡牌 Roguelike 符文远征的可测试规则内容。它只依赖可选的 Cocos AIR [卡牌战斗规则配方](card-battle-recipe.md)与现有随机配方，不进入默认运行时或发布包。它还不是完整游戏。

## 内容与调用

- `getRuneContent()` 返回调用方自有拷贝：40 张具有不同费用/有序效果组合的卡牌（进攻、守护、炼金、辅助各 10）、12 个普通敌人（每章 4）、3 个 Boss、15 个事件（每章 5）。名称为中英文，所有定义都提供实际规则数据。Boss 此阶段为不同生命/意图序列，不宣称实现多阶段 AI。
- `createRuneHero('assault' | 'warden' | 'alchemist')` 返回三种不同的 10 张起始牌组，包含生命、上限、金币和牌库。后续需平衡并验证三种路线均可通关。
- `createRuneEncounter(hero, enemyId, seed)` 产生实际卡牌战斗和规范配置，可供后续战役存档调用。入场血量与最大血量分别保留；调用方对象不被修改。
- `applyRuneEvent(hero, eventId, optionId)` 实际执行生命、上限、金币、加牌或移牌的原子事务。每个事件有两种不同的有意义选项和安全离开选项；生命致死、金币不足、牌库满/移牌失败时拒绝整个事务，不写一半。
- `createRuneMap(seed)` 返回 3 章有向无环图（每章 17 节点，共 51）。每章入场战斗、中间多路线战斗/事件/商店/休息与必经 Boss，Boss 通向下一章，最后 Boss 结束。固定 seed 保证内容分配和路线一致；所有节点可达、无死路、任何完整图路径都经过 3 个 Boss。地图拓扑固定，seed 只调整内容和分支种类。此处的“路径可达”不是战斗一定可赢或产品通关证明。

## 运行验证

```sh
node --test tools/verify/rune-expedition-content.test.cjs tools/verify/card-battle-recipe.test.cjs
```

测试用项目 TypeScript 4.9.5 严格编译真实源文件，在 Node 内实际调用每张卡、所有敌人意图、事件的每个实质分支、安全离开和 100 个种子地图；原规则测试一并保留。旧存档缺省初始生命签名不变，显式 `playerInitialHp` 仅影响新配置。

## 尚需完成

战役状态机（路线、连续战斗、奖励选择、实际商店/休息、事件只能触发一次、章节 Boss 结算、保存/恢复、三玩法构筑通关），随后将整个业务循环接入实际独立安装的 Cocos AIR SDK 的 UI/输入/音频/资产保存。当前没有商店交易、30–45 分钟人体验、人工通关、物理 GPU 性能、Windows 或 Steam 验收的证据。
