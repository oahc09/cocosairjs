# D12 — Shader / ESM 与 D10 集成验收清单

核对基线：`f6f4d7d864100cd658a13520b0fc89245f8257f2`（2026-12-22）。
这是候选验证合同及当前证据边界，不是已签收发布记录。既有
[农场 12 API 契约](api-contracts-farm-surface.md)、[D10 能力边界](d10-capability-boundaries.md)
及其历史台账保留，不回写历史 PASS、不改变 Agent benchmark 基线。

## Shader 证据（D12-09）

复用既有 shader-preflight CPU 静态诊断、WebGL2 原生 GFX MRT fixture；
新增 per-arm `air-shader-native-evidence/1` 证据。原生 `getShaderSource`
返回字节严格匹配 preflight 规范化 GLSL3 加引擎的版本指令；
编译状态、链接所含两个具体阶段、实际 Draw 当前 Program 和每帧两个
MRT 像素标记全部匹配，才接受。记录逐阶段 SHA-256、源及 readback。
`cold/prewarm` 各自保留证据，不把页面重建当作物理驱动冷缓存。

- CPU 负例：`node --test tools/verify/shaders/shader-preflight-evidence.test.cjs`。
- 浏览器：使用同一次构建的 SDK、shader-preflight 与 source-binding，
  运行 `node tools/verify/shaders/shader-preflight-browser.cjs --out=output/d12-shader-native --browser=chromium --compare-first-frame=1`。
- 候选 helper 的 3 组 Node 断言通过（包含多种篡改、遗漏、错误阶段/链接/绘制/读回拒绝）；真实改后浏览器入口尚未复跑。
  WebGPU/WGSL 实际转译和物理 GPU 性能不在该 WebGL2 证据的声明范围。

## 通用 ESM 生命周期（D12-09）

`tools/benchmark/runner/browser-runtime.cjs` 已包含隔离 context、构建、
资源服务、generation 取消和 browser/server 清理；现行 Benchmark
要求具体 AirApp，不宜直接改写其 benchmark 合同或开放任意 URL。
实验性的 `trusted-esm-lifecycle.mjs` 只接收调用方已审核、已 import 的
ESM namespace，默认导出函数接收 `{ canvas, signal }`，可异步返回 cleanup。
Stop 同步发出 abort，等待 initialize 最终返回的 cleanup 并仅调用一次；
不注入 engine 或工具，不负责 sandbox、网络/路径允许列表或 GPU 能力。
取消不保证未合作的初始化立即停止；宿主仍须管理外层 deadline、
隔离 context 的关闭，且同一 canvas 重用前须 await stop。初始化抛错且未返回
cleanup 的资源仍由模块自行负责（包括处理 AbortSignal）。

运行 `node --test tools/benchmark/runner/trusted-esm-lifecycle.test.mjs`。
6/6 Node 实际 ESM/异步生命周期测试通过；未迁移原 BrowserRuntime，
未完成浏览器原生 canvas 绘制、主机独立清理或模型 Agent Gate。

## D10 更新与必须复跑的实际验收

旧台账中的 #45 未合入条目已经过时：#43、#44、#45、#46、#47、#60、
#61、#63、#66 已合入 main。以下历史证据不等于当前 main 全套复跑；
GitHub API 未返回该 exact main push workflow run，不据此推断 CI 成功。

| D10 | 历史证据/边界                                        | 本轮实际待复跑或验收                                                                               |
| --- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 00  | #43 基线审计，#46 源码导出对齐                       | 冻结 main、SDK、测试清单和 source-binding                                                          |
| 01  | #43 录制式 GL stub；真实 TBDR 带宽未验               | WebGL2 离屏 FBO resolve→discard、仍读取附件保留；移动硬件带宽另验                                  |
| 02  | #44 CPU merge，#47 隔离真实 WebGL2 字节读回          | exact built SDK 动态 buffer 局部上传与 resize round-trip；WebGPU copy/resize、完整性和物理性能单列 |
| 03  | #45 opt-in CPU flat-track                            | 同条件动画/原生轨道、事件和 cubic spline；真实渲染/内存独立                                        |
| 04  | #45 CPU；#60/#66 isolated GLSL WebGL2 实际读回       | 实际 Cocos effect 接入、正常/切镜/resize/reprojection/validity/多帧，真实 GPU 时间                 |
| 05  | #45 Spark CPU 参考；GPU 排序/遮挡未验                | 使用 current SDK + Spark 实际输出，主/离屏/第二相机与首次排序，动态生命周期                        |
| 06  | #45 bounded chunk reader CPU；实际入口未迁移         | 截断/取消/重试/零半成品及真实资源入口；不强行引入 ZIP                                              |
| 07  | #43 CPU picking；无公开 GPU picking；类型/缓存未展开 | DPI/viewport 浏览器命中与 shader 编译证据；Effect 缓存另设真实回归                                 |
| 08  | #43 尺寸模拟 Pixel Snap；回收/UBO 未验               | 364×384 及 resize/DPR 像素与输入；闲置回收/UBO 独立；物理背屏不由模拟替代                          |
| 09  | #43 headless 帧重入；#61 session observer 顺序       | 真浏览器完整生命周期/宿主监听/重入，释放后零回调                                                   |
| 10  | #43 12 API headless 契约；#46 复跑且入口对齐         | current SDK tarball consumer + browser evidence，verified coverage 不从 claimed/headless 推断      |
| 11  | #45 精简 Engine Gate 4/12；其余分散                  | 全部定向 regression 后独立验收 Engine Gate、Agent Gate、Hardware Gate                              |

Agent Gate：原 36 Pair/72 Run 双引擎实验未执行，不以人工 fixture、
CPU helper 或 Shader WebGL2 readback 冒充；保留冻结 fixture/seed/输入。
Hardware Gate：云端软件 GPU / headless 不是物理移动 GPU、真机背屏、能耗或
长期热稳定性。禁止将这些仍缺的验收标记 PASS。

参考：three.js #35920（Shader 源对照）、BabylonJS #19398（ESM
default entry、canvas / signal / async cleanup）。本候选为独立实现，
没有引入上游代码或新三方依赖。
