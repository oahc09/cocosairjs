# 符文远征：三章战役规则状态机

`tools/recipes/rune-expedition-run.ts` 是可选的完整规则级战役状态机，组合 [卡牌战斗](card-battle-recipe.md) 和 [内容/章节地图](rune-expedition-content.md)。不进入默认引擎 bundle。真实图形、音频、输入、商店 UI 和持久化文件仍由 Cocos AIR 业务端接入。

## 规则闭环

- 以 `createRuneCampaign(seed, archetype)` 启动，archetype 为 assault、warden 或 alchemist，`map()` 提供固定地图，`snapshot()` 提供当前阶段、可达节点、HP、牌库、金币、战斗状态。
- `dispatch({kind:'route',revision,node})` 仅允许当前相邻节点，不允许再次访问。实际战斗使用卡牌规则配方的独立 battle revision，外层 campaign revision 防止重复指令。战斗每步真实结算 HP；胜利给章节金币、三张不同的种子确定奖励，可选一张或跳过。失败即终止。
- 商店三种固定种子出货，价格由卡费、稀有度和章节共同决定，每件只可购买一次。休息回复最大生命四分之一向上取整或离开。事件选择只能执行一次，使用已验证的实际原子规则。所有错误命令保持当前状态/随机结果/命令历史不变。
- 三个 Boss 都必须实际获胜，最后 Boss 的奖励阶段结束才进入 victory。死亡进入 defeat，终局不接受新命令。战役留存每次节点访问/完成、已击败 Boss、最近战斗结果；战斗的实时卡牌和敌人意图由 `battleCard(instance)`、`battleIntent()` 查询。
- `save()` 输出 schema 1、内容和规则签名、seed、archetype、bounded 32768 条命令日志、完整状态。 `createRuneCampaign(seed, archetype, saved)` 从初始规则执行每条命令并比对整份状态；不同内容版本或无效状态拒绝。当前没有跨内容版本迁移，不是加密签名或真正磁盘原子保存。

## 实际验证与平衡

```sh
node --test tools/verify/card-battle-recipe.test.cjs tools/verify/rune-expedition-content.test.cjs tools/verify/rune-expedition-run.test.cjs
```

实际 TypeScript 4.9.5 编译、Node 执行规则。固定 12 个 seed × 3 起手构筑，原始平衡进攻 0/12、守护 2/12、炼金 1/12 胜利，失败集中最终 Boss。保留失败记录，仅调整空星之主的生命 145→120 以及其攻防、毒、治疗意图，再用同一组 seed 和未经改动的合法策略复跑：进攻 8/12、守护 7/12、炼金 7/12 获胜。三类均以 seed 11 完整通关三章、21 个节点和三个实际 Boss，并逐状态验证续跑一致。中途战斗、奖励、商店等存档恢复、错误路线、非法命令、重复购买/事件、死亡终局均有独立测试。

这只是可重放规则级通关和初步平衡证据，不能等同 30–45 分钟的人类体验、三种正式构筑人工通关、已完成真实渲染或 Steam 发行验收。实际业务程序需要在 npm R12 SDK 上制作可操作菜单、地图、战斗、奖励、商店/事件、暂停、设置和存档恢复，再逐项实测。
