# Commercial Game SDK v1.0 集成候选：2026-12-23

此为内部可评审源代码候选，不是已提交 PR、正式 SDK release、Steam 包或 Windows 运行签收。基线固定 `f6f4d7d864100cd658a13520b0fc89245f8257f2`（#66 后）；此处没有修改无关用户源码。外部验收边界见 master task status。

## 合并来源和实测
- 已验证核心 R12 源补丁按顺序应用：G01 native game clock/gamepad；G04 action/上下文；G05 音频/room mixer；G06 focus；G07 i18n；A01/A03 asset manifest；R11 canonical d.ts；R04 测试正则。只应用了有来源、可复现的差异。全源码 typecheck exit0。聚焦 Node 109/109、host 操作/协议/故障恢复 12/12、两套受影响 Jest 10/10；测试范围非全套。
- 真正从当前源码重新构建 default feature ordinary variant，compile receipt 1063/1063 源哈希与 R12 canonical 完全一致、当前源全匹配。原始 JS SHA `2844386225c8dc9ef14078f78217458c0bbde32694fd8023f76a36b6ba10423e`；与先前 canonical raw 188797 行对照，只有构建日期/编号两行不同；没有把旧 npm 包冒充当前构建。实际新 JS 在真实 Chromium WebGL2 运行折光秘境并成功操作解谜，观察到 build metadata、运行字节 SHA、90 逻辑砖/8实例，零错误。R12 已验 min/DTS 仍作为版本独立证据，不声明本次重新生成整个发布包。
- A/B/C 真实最新规则源编译（15个 ESM/CJS 比较项）与随游戏的已验规则逐字节一致。实际新装三份固定 R12 SDK，运行时普通 JS SHA `753a479bec1a31fef4bc362f00a6d255ae63abca263ab318c3704c461f779b18`。三款真实重新 pack/install 产物 manifest 与先前验证完全相同：A rev3 20 assets，B rev2 16，C rev5 33；三款 manifest-only server 实际启动、原生点击与退出、7音频加载/款、SDK 实际 69 项依赖及 hash 验证、无外部 HTTP、无 runtime errors。不是重复全量产品人工签收。
- 修复实际集成缺口：原例子的 package.json/lock 指向临时恢复目录，新增验证 SDK tarball 的 `commercial:install` 固定内部 depot、真实离线 npm ci；新增 `commercial:pack` 三款全量原子输出。实际重建三份清单和独立安装，仍与原始发布候选完全一致。宿主 prepare-rune-host 补充当前 game.mjs 实际所需 menu-actions.mjs，20项宿主清单与已验证的 Windows R4 静态清单完全一致；未执行 Windows。
- R03 真实角色动作场景经过格式化后再跑 17/17 实际原生动画验收、资源释放通过。R05 为独立真实训练，R01/R02 为实际 C 画质/性能改造；保留真实业务验收及源码证据范围，不把软件 GPU 标正式硬件。

## 如何检查
从 pinned main 应用候选 patch 后，按 `tools/commercial-sdk/README.md` 安装并准备包（需要另行提供已哈希核对的 R12 SDK tgz、Node/npm、Playwright/Chromium）。无网络、无 Steam 凭据、无全量发行。示例入口明确为内部独立游戏、非 Gallery 自动发布项。

```sh
npm run typecheck
node --test --test-concurrency=1 tools/verify/{gamepad-action-input,gamepad-snapshot-source,audio-mixer,menu-focus,i18n,game-asset-manifest,card-battle-recipe,rune-expedition-content,rune-expedition-run,grid-navigation}.test.cjs tools/build/upstream-dts-surface.test.cjs tools/verify/box3d/game-clock-control-source.test.cjs examples/box3d-trigger-lifecycle/tests/cleanup.test.mjs examples/rune-expedition/campaign-store.test.mjs examples/refraction-sanctum/{board-finish,tile-batches}.test.mjs
node --test tools/commercial-sdk/{game-platform,local-resource-contract,save-slot}.test.mjs
npm test -- --runInBand test/smoke/port-gap-audio-service.test.ts test/smoke/port-gap-scene-release.test.ts
```

## 未完成的正式验收
- Q02：官方 verify:file-map exit2，配置的上游完整源码目录不存在；不能把它算通过。基线烟测清单已陈旧，201 suites/实际文件283，另有旧 totals 3318 与列表3320不一致。当前只针对两受影响 suite 的真实报告新增3个测试通过（10条实际），未修改全量清单冒充全套通过。正式全量测试、跨平台/真实硬件、SBOM/完整 PAL/Spark 权属链独立处理。
- T01：当前 CLI 是候选仓库工具，已解决三现有项目安装与打包，不等于从 SDK tarball 启动新项目直到真实 Windows EXE 的任务要求。需要单独验证独立目录 CLI/template 发放、真实离线启动、独立复审。
- 8h 无间断、真实 GPU性能/热/内存、Windows 客户端、Steam 账号/商用素材权属未验。R02 受控提交完成均值降低、同画面零差；受控 P95 增大而实时 RAF P95 本轮下降、RAF中位略增且云端严重波动，不能作为硬件顺滑/60FPS 证据。
