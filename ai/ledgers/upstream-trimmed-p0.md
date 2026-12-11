# 上游更新精简版 P0 执行台账（2026-12-10）

计划见 [../plans/upstream-trimmed-p0.md](../plans/upstream-trimmed-p0.md)。
基线 main `6f03346` + PR #41 分支 `fix/agent-pain-points-20261210`（未合入）；
本轮分支 `feat/trimmed-p0-20261210` stacked 于其上。环境：Linux x86_64、Node v24.22.1、
jest + jsdom + HEADLESS。无真实 GPU，相关项标 BLOCKED。

## 能力差异表（D10-00）

| 能力 | 审计前现状 | 本轮增量 | 状态 |
| --- | --- | --- | --- |
| GFX Load/Store 枚举 | `LoadOp{LOAD,CLEAR,DISCARD}`/`StoreOp{STORE,DISCARD}`，默认 CLEAR+STORE（保守） | 不变 | 已核实 |
| WebGL2 附件丢弃 | begin 只处理 loadOp discard；**storeOp 全文件无引用**，DISCARD 声明被静默 STORE | endRenderPass（resolve 之后）对离屏 FBO 的 DISCARD 附件 `invalidateFramebuffer`；默认 FBO 保守跳过 | 已修复+测试 |
| WebGPU 附件丢弃 | color/depth/stencil storeOp 已正确映射 discard | 不变（对照测试锁定） | 已核实 |
| 后处理 helper | 临时目标被后续 stage 采样，无可证明可丢弃附件 | 不改，保守 Store 保持 | 已核实 |
| GPU picking | 无 id-buffer 读回公开 API；`readColor` 为整块颜色读回 | 钉 CPU 拾取链三段坐标合同 | 已补测；GPU picking 不支持（明示） |
| Pixel Snap 364×384 | `ui-pixel-perfect.ts` 已有实现与基础测试 | 补分数坐标/非对称 letterbox/嵌套/命中/无漂移 | 已补测，无 bug |
| 帧重入 | step-clock legacy 路径无 pending 守卫，嵌套 `step()` 重入 tick（实测一次推进 2 帧） | legacy 与 owned 一致拒绝嵌套，pending 覆盖整个 tick | 已修复+测试 |
| 宿主事件/生命周期 | session-scope/SceneStack/app 已有合同 | 补快照语义、宿主监听保留、50/25 次循环回基线 | 已补测，无 bug |
| API 契约实证 | examples claims + coverage 结构存在，verified tier 为 0（既存） | 农场面 12 契约正/负行为断言 + 清单文档 | 已补测；浏览器 verified NOT_RUN |
| Button 导出面 | 构建产物导出 Button，源码入口 `src/index.ts` 未 re-export `src/exports/ui` | 仅记录，未改（待单独决策） | 观察项 |

## task → test → evidence 映射

| 任务 | 测试文件 | 用例数 | 证据 | 状态 |
| --- | --- | --- | --- | --- |
| D10-01 | `test/smoke/attachment-lifecycle.test.ts` | 9 | 录制式 GL stub 断言 invalidate 调用/顺序/跳过条件 | PASS（headless） |
| D10-07 | `test/smoke/picking-coordinates.test.ts` | 16 | DPR 1/2/3、非全屏 viewport、Y 只翻转一次、hitTest 镜像不命中 | PASS（headless） |
| D10-08 | `test/smoke/pixel-snap-small-screen.test.ts` | 14 | 364×384 分数吸附 ≤0.5px、letterbox、嵌套、60 帧无漂移 | PASS（headless） |
| D10-09 | `test/smoke/frame-reentry-lifecycle.test.ts` | 15 | 嵌套拒绝、销毁后零回调、宿主监听保留、循环回基线 | PASS（headless） |
| D10-10 | `test/smoke/api-contracts-farm-surface.test.ts` | 12 契约 / 69 expect | 每契约一正一负；清单 `docs/reference/api-contracts-farm-surface.md` | PASS（headless） |
| 集成 | 上述 5 文件 + `air-agent-pain-points.test.ts` | 69 tests | `npx jest <6 files>` 6 suites 全过；`npm run typecheck` exit 0 | PASS |

focused 回归（各路自跑）：附件相关 4 suites/28 tests、pixel/session/input 相关 5 suites/46 tests、
契约邻近 4 suites/11 tests，均 PASS。

## BLOCKED / NOT_RUN / 既存问题

- **BLOCKED**：移动 TBDR 带宽收益（无真机/物理 GPU，不宣称）；真机 DPR 与背屏实测；
  真实 GPU picking（无此公开能力）；SceneStack 输入屏蔽在真实浏览器 at-target 监听顺序下未验。
- **NOT_RUN**：浏览器 verified 证据重采（example campaign）；`docs/test-inventory.json` 更新
  （需全量 jest 绿跑后 `--update`）；完整 Jest 全量发现。
- **既存失败（非本轮引入）**：`verify:api-coverage -- --check` 三 tier verified 均为 0、
  5 例证据陈旧；`verify:file-map` 本机缺上游 cocos4 checkout（需 `COCOS_UPSTREAM`）无法运行；
  `verify:doc-refs` 5 条新断链均为本机缺失的 `build/` 产物引用，与本轮文档无关。
  `verify:web-only` PASS。
- **观察项**：Button 源码入口导出面与构建产物不一致，待单独决策是否补齐。

## 改动文件清单

- 代码：`src/cocos/gfx/webgl2/webgl2-commands.ts`、
  `src/cocos/gfx/webgl2/webgl2-primary-command-buffer.ts`、`src/air/step-clock.ts`
- 测试：`test/smoke/attachment-lifecycle.test.ts`、`picking-coordinates.test.ts`、
  `pixel-snap-small-screen.test.ts`、`frame-reentry-lifecycle.test.ts`、
  `api-contracts-farm-surface.test.ts`
- 文档：`docs/UPSTREAM.md`、`docs/upstream-file-map.json`、
  `docs/reference/api-contracts-farm-surface.md`、`ai/plans/upstream-trimmed-p0.md`、
  `ai/ledgers/upstream-trimmed-p0.md`、`ai/README.md`
