# D10 上游更新最终台账（D10-11 集成验收，2026-12-12）

计划：`CocosAirJS-Upstream-Update-Plan-2026-12-10.md`（12 工作包）；
精简 P0 台账见 [upstream-trimmed-p0.md](upstream-trimmed-p0.md)。
分类口径：**VERIFIED**＝有可复跑证据（注明 headless/CPU 边界）；
**研究不采用**＝有证据支持的不适用/明确拒绝；**BLOCKED**＝缺环境/预算/待汇总，
不计 PASS；**FAIL**＝已复现未修复。本轮无 FAIL。
环境：Linux x86_64、jest + jsdom + HEADLESS，无物理 GPU；软件/headless
证据不冒充真机、TBDR 带宽或 GPU 性能结论。历史 Golden 未改，
draft 未晋升 stable，版本号未改。

## 逐项分类

| 项 | 分类 | 落地状态 | 证据（测试文件 / PR） | 能力边界 |
| --- | --- | --- | --- | --- |
| D10-00 基线审计 | VERIFIED | 已合入 main（PR #43） | `ai/ledgers/upstream-trimmed-p0.md` 能力差异表 + task→test→evidence 映射 | 审计结论以当时基线为准；Button 源码入口导出面不一致为观察项，未改 |
| D10-01 附件生命周期 | VERIFIED（headless）；TBDR 带宽 BLOCKED | 已合入 main（PR #43） | `test/smoke/attachment-lifecycle.test.ts`（9 用例，录制式 GL stub 断言 invalidate 调用/顺序/跳过） | WebGL2 离屏 FBO 的 DISCARD 附件在 resolve 后 `invalidateFramebuffer`；默认 FBO 保守跳过；无依赖证明不 discard；移动 GPU 带宽收益未测，不宣称 |
| D10-02 动态 Buffer 区间合并 | VERIFIED（CPU）；GPU 上传计时 BLOCKED | 已合入 main（PR #44） | `test/smoke/buffer-update-ranges.test.ts`（10 用例，R05–R07）；`docs/UPSTREAM.md` 2026-12-12 条目 | 显式 queue/flush 边界内合并相邻/重叠区间；稀疏区间仅完整 CPU shadow + 阈值内桥接；不跨可见性边界、不改即时 update 语义；`Buffer.update` 新增可选目标偏移（默认 0） |
| D10-03 动画轨道扁平化 | VERIFIED（对照原型，待合入） | PR #45 分支 | `test/smoke/animation-flat-track.test.ts`（6 用例，R08–R10：与原生 RealCurve 对照、角度误差 ≤0.01°、retained heap 采用门槛 ≥20% 以断言冻结） | 编辑 API 与 glTF CUBICSPLINE 语义不动；事件/对象轨道保留原语义；heap 为 headless/jsdom 数，非真机；是否全面替换原生轨道以 PR #45 审阅为准 |
| D10-04 SSGI 原型 | VERIFIED（CPU 原型，待合入）；GPU 接入 BLOCKED | PR #45 分支 | `test/smoke/ssgi-prototype.test.ts`（7 用例，R11–R14：最后 8 帧亮度变化 0.0224%、无/单/多反弹 0.530/0.709/0.829、法线编码误差 A/B、历史污染检查） | 独立可选原型，未接默认管线、未导出正式公共 API、GLSL 未编译；真实 GPU 时间/带宽未测，不宣称完整 GI |
| D10-05 Spark Mip-Splatting | VERIFIED（CPU 参考，待合入）；GPU 排序/遮挡 BLOCKED；Reverse-Z 研究不采用 | PR #45 分支 | `test/smoke/spark-mip-splatting.test.ts`（6 用例，R15–R17：时域 RSD 0.6108→0.0016、亮度偏差 ~1.4%、DPR² 换算、非法 blur 报错） | 上游 Spark 2.3.1 shader 已含等价低通，未重写 shader；AIR 增 typed `resolveSparkMipSplatting` 与 CPU 参考，默认视觉不变；未知训练 metadata 不猜测；Reverse-Z 无投影/清深度/比较链，明确拒绝；真实 GPU 排序/遮挡未验 |
| D10-06 流式资源 chunk reader | VERIFIED（独立原型，待合入）；真实入口迁移 BLOCKED | PR #45 分支 | `test/smoke/chunk-reader.test.ts`（3 用例，R18–R20：20/40/80MiB×1/16/64KiB 哈希一致、峰值队列=单 chunk、截断/取消无半成品） | 仓库无 ZIP/archive 真实入口，未引入资源包格式/依赖；Spark FileLoader 累积与 glTF 整块加载为已登记迁移对象，未在本轮改合同；未导出正式公共 API |
| D10-07 Picking/Shader/Effect 缓存 | VERIFIED（坐标合同，headless）；GPU picking 研究不采用（无公开能力）；Shader 类型/Effect 缓存子项 BLOCKED（本轮未展开） | 已合入 main（PR #43，坐标部分） | `test/smoke/picking-coordinates.test.ts`（DPR 1/2/3、非全屏 viewport、Y 只翻转一次） | CPU 拾取链三段坐标合同已钉；无 id-buffer GPU picking 公开 API，明示不支持；GLSL/WGSL 色彩类型与共享 Effect 生命周期未在本轮复验，不计 PASS |
| D10-08 Pixel Snap/闲置回收/UBO | VERIFIED（Pixel Snap，headless）；闲置回收/UBO 池 BLOCKED（本轮未展开）；真机 BLOCKED | 已合入 main（PR #43，Pixel Snap 部分） | `test/smoke/pixel-snap-small-screen.test.ts`（364×384 分数吸附 ≤0.5px、letterbox、嵌套、60 帧无漂移） | `AirPixelPerfect` 保持原默认、render-only 语义；364×384 为尺寸模拟，非荣耀 700 类真机/背屏实测；idle 回收与 UBO 池压力未测 |
| D10-09 帧重入/宿主事件/长期编辑 | VERIFIED（headless） | 已合入 main（PR #43） | `test/smoke/frame-reentry-lifecycle.test.ts`（嵌套 step 拒绝、销毁后零回调、宿主监听保留、50/25 次循环回基线） | 单 runtime 合同不变，不以多 iframe 冒充同 document 多 App；真实浏览器 at-target 监听顺序未验 |
| D10-10 可执行 API 契约 | VERIFIED（headless）；浏览器 verified NOT_RUN | 已合入 main（PR #43） | `test/smoke/api-contracts-farm-surface.test.ts`（12 契约、每契约一正一负）；`docs/reference/api-contracts-farm-surface.md` | 农场实际导入面首批 12 契约；examples verified tier 仍为 0（既存），浏览器证据重采未跑，不计 API PASS 的浏览器部分 |
| D10-11 集成验收 | VERIFIED（本地 Engine Gate 精简版）；Agent/Hardware Gate BLOCKED；完整 campaign NOT_RUN | 本台账 | `test/smoke/d10-engine-gate.test.ts`（4 聚焦任务，见下）；`docs/reference/d10-capability-boundaries.md` | R32 全量签收未达成：PR #45 未合、双引擎 Benchmark 与完整 example campaign 未跑；不得标记发布就绪 |

## Engine Gate 本地证据（精简版，4/12 聚焦任务）

`test/smoke/d10-engine-gate.test.ts` 复用现有模块做真实断言，不复制既有套件：
1. 附件复用/discard：仅 DISCARD 附件 invalidate 一次，STORE 与默认 FBO 不动，默认 CLEAR+STORE 保守。
2. 局部 Buffer 更新：相邻区间合并为一次上传、稀疏区间独立、未改字节保持。
3. Spark 缩放：远距低通抬升协方差且 alpha 补偿 ≤1、近距变化 <5%、DPR² 换算、默认策略与上游一致、Reverse-Z 明确不支持。
4. API 错误诊断：`AIR_E_APP_OPTIONS`/`AIR_E_CANVAS`/`AIR_E_PHYSICS_BACKEND` 编码错误、Spark 字段级报错、Buffer 越界拒绝。

其余 8 个聚焦任务（动画阵列、SSGI、资源取消重试、Picking、Shader 色彩类型、
Pixel Snap、回收、帧推进）的证据在各自套件中，未在本文件重复。

**Agent Gate：BLOCKED**——无模型预算，未执行 36 Pair / 72 Run 双引擎
Agent Benchmark，不造假、不以 Engine Gate 证据替代。
**Hardware Gate：BLOCKED**——无物理 GPU/移动设备，SwiftShader/headless/
移动 viewport 不等价真机。

## 剩余 BLOCKED / NOT_RUN 清单

- D10-04 GPU 接入/真实 GPU 时间、D10-06 Spark FileLoader 与 glTF 流式迁移（合同决策）。
- PR #45（D10-03/04/05/06/11）未合入 main，合入后需在集成提交上复跑相关套件。
- 移动 TBDR 带宽、真机 DPR/背屏、真实 GPU picking（无公开能力）、Spark GPU 排序/遮挡、Buffer GPU 上传计时。
- D10-07 Shader 类型/Effect 缓存、D10-08 闲置回收/UBO 池子项未展开。
- Agent Gate（无模型预算）、双引擎 Benchmark、完整 example campaign、浏览器 verified 证据重采、实际 tarball consumer 复验。
- 既存问题（非本轮引入）：`verify:api-coverage` verified tier 为 0；
  `verify:file-map` 本机缺上游 cocos4 checkout；Button 导出面观察项。
