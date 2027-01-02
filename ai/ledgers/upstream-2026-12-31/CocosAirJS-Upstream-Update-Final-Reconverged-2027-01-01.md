# 12 月 31 日上游更新任务：最终候选增量验收（2027-01-01）

## 结论

原任务书 22 项观测、16 个工作包、12 个可运行示例均已有处置台账及真实工程切片；**未达到原任务书全部 G00–G15 验收，也没有提交最终 PR。** 不把尚缺完整通用能力、仍未达到固定画质门槛、真机与独立 Agent 的项目写作通过。本文是原 09:37 收口报告的后续实际新增，旧报告和原始失败保留。

## 最新真实源码及构建

- GitHub: `feat/upstream-update-2026-12-31`，源码检查点 `dadf8be06a9950029d0ab585a321683e2705087a`；本地等同 tree `4d00053beed005b91e3609a57e142fe727a63109`，生成状态由真实构建产生。
- 最终完整官方 `npm run build:all` 自然退出 0；发布检查 5 markers × 2 bundles PASS。DEV `310d578af94bfcb895ea10287f723741df928a006ba8a537a2f4d511d337fe9f` (1096/1096 compiler inputs exact), MIN `930517db9d475232e64026d7a8cc596edfe31651cc4546eefcdc374032e0e7a0` (1094/1094 exact)。真实 canonical dts 不变，公开 API inventory 12,392，原 12,391 和原 required 1,268 保持，增加 1 个 `PipelineStateManager.prepareRenderPipelineStateAsync` canonical unit。
- 真实全仓 TypeScript、固定上游 file map 1,435 rows / 375 modified、web-only 1,292 reachability、builtin source/output hashes 通过；官方冻结 7,685 source / 79 artifacts，49 required artifact 路径，独立 snapshot 校验 errors=[]。此处 frozen identity 包括构建实际 counter 328；源码分支尚未混入不一致的旧/新 build receipts。实际构建归档包含准确生成状态。
- 独立 Spark 模块本轮引用前一实际 `7ca950d1 build:spark` 成功产物。实际 Spark 源、exports、generator、notice、许可文件无变更，JS/map/dts/meta 实际 hash 与原构建逐字节一致；不是本次 `build:all` 重新编译 Spark。
- 官方固定引用：shader-effects `dbfd42abe341e7a6ea0b8ea1f5bab018b8e8439a`，MaterialX `7b64921ef1d42f2d57871e9d2c43dc11f041f26b`，真实 CursorTrail 工作文件与固定 Git blob 精确比较、官方 prepare reference 成功，固定 cocos4 `557b06f7e636572a15a426eb8c2387f40b92798a`。

## 原报告之后新增的实体功能及运行证据

| 原任务工作包 | 新的实际工程成果 | 仍未签收的合同 |
|---|---|---|
| U01 / G01 | 锁定 official Three r187/r188，实际 8 个旧 import TS 编译由 r187 通过到 r188 8×TS2307；迁移后 8 编译通过。四正常 authored glTF 在两版本和 CocosAirJS 独立 origin/context 4/4、4/4、4/4；42 独立颜色 ROI 零误差。真实 r187/r188 四实际 PNG/RGBA 完全相同，非线性色的 gamma2/sRGB 语义区分。 | 所有生态迁移示例完整动态效果、来源未知/安全适用性、真正独立签收不冒称通过。 |
| U02 / G02 | 普通 WebGPU PSO async API 复用真实 cache/descriptor/IA/RT，native GPU driver失败/取消/共享重试；两种独立实际首绘 packet（UNORM1x、HDR4x）30/30，首绘3次均使用之前 actual async prepared pipeline。明确 opt-in 单 offscreen RasterPass 普通图调用，4 fresh pages/9 attempts，5 实际成功各2 native PSO，4 拒绝0提交/绘制，relative warm target 保留，6 PNG实同。从发现式 replay 进一步做到真实受限冷启动。 | 非单一受限图、任意多 pass/全 scene auto admission 与所有后端未完成，未知 graph failclosed；实际物理 P95。 |
| U07 / G07 | 真实纯 Morph、纯实时 UBO Skin、Morph→Skin组合、真实 F32 realtime joint texture 四条起始/非静止 prior/reset native GPU motion，actual silhouette/native独立 oracle IoU=1，UV误差均<.0004。合法glTF 256 joint control 与 CodeFirst 257真实rig/高slot255，不声称 glTF 257支持。正式HBAO native DepthTex grid bug 定位和修复：100原图 byte exact，67 core SSIM .955993→.958875，50 .909096→.947446；旧错误直接验证真实 uniform640×400、DepthTex 320×200，真实Custom binding remap 0:3 guard修复。最终 SDK `310d578a` 实际 selected material、四真实program、前三shader九macro与combine原三宏独立通过；33原生图、无 error，32/33与上一实际候选相同，唯一resize最终50% native depth182×192 符合364×384。 | rich50 原门槛 .95 **仍实际 FAIL**；不能以基础场景或调ROI掩盖。物理/GI额外动态、packed/baked/未知 motion明确不支持。 |
| U11 / G11 | 普通 global cubemap GGX 与明确 opt-in layered clearcoat 实际 168 rows，84新值白炉精确1、84默认不变；布料 sheen 独立 Charlie/Neubelt 物理积分表 49 held-out误差≤.00473，实际288 rows、独立彩色36均误差≤.000237，legacy144精确；真实2D panorama→PMREM→RGBE cube 与 sheen+coat、OPAQUE/MASK/BLEND实际144，明确不是直接2D环境采样。 | 独立 fuzz/普适任意层叠/光谱/全部环境 probe 物理参考及物理性能未闭环。 |
| U12 / G12 | 真实 Custom ordinary point/ranged light admission、UBO/ranged单位修，12 native PASS/96 PNG；WebGPU opt-in 单view实际native、独立 per-camera material/UBO/descriptor 的 experimental multiview，overlap/disjoint各15实际状态60PNG、每view像素同单独view，真实native binding/RT/resize/外部恢复，重复主相机与未注册相机 overlap 拒绝。10/100玻璃双view5warm+8测量：1/2capture graphs，实际 draw14/28及104/208，native buffers全部退役60/60和600/600。默认/GL2/single controls实际继续通过。 | 实验接口明确支持边界，不称通用deferred/instancing/MSAA/mip等全组合；软件GPU帧+readback不是硬件GPU计时预算。 |
| U14 / G14 | 最终真实 npm PACK SHA `38da460b6befeefd0512dd23d767472fbefb4f2e563fb07aa9461b422ebb0ffd`，7,769,615B。相同完整tarball 实际固定消费者和标准消费者均exit0；TS4.9.5/5.9.3 正负声明、官方WebGPU类型兼容均0，3×12检查，三实际帧 SHA `ce98a71f18a220729f7beb2881ac97cc03d31821b75dbc557183d0bf0d644a69` 相同。七模式 importmap/min/nested-CSP/Vite dev/prod 7/7，原工具证实 installed DEV prefix `12553045e2bf1edc` 与同包相符；原工具未记录其完整包SHA，不虚报。 | 真实独立 Agent 生成 cohort、跨主机签收、原完整 slower-scene/polyglot矩阵未验，不能三固定受控消费者替代 Agent 独立签收。 |

## 证据边界

- 当前原任务12个可运行入口与源/资源/测试回执保持；旧历史 Gallery 196 frozen / 19 draft，严格要求当期完整稳定例与真实发布签收，不能擅自晋级。
- 全量 inventory 的实际 final 338 个 suite 与原201冻结全部保留、+137。只有真实所有 suite 执行之后填写自然终态；不修改 baseline 以降低门槛。
- Chromium158/WebGL2/WebGPU / SwiftShader、WebKit26.5 可运行合同结果与真实 Firefox153 环境不支持分离。Firefox曾实际 headed 无 DISPLAY、headless WEBGL2_REQUIRED；不得当作通过或物理替代。
- 真实硬件桌面GPU、Android Adreno/Mali、至少60warmup+300 frames×3的真实性能/温度协议缺失。实际软件 GPU 证明算法、Pixel、resource invariants，不保证物理GPU耗时。
- 未声称完整所有自动shader多pass、普适物理材质、所有原生设备、独立Agent签收。“开发完成”“工程签收”“PR合入”“正式发布”分别验收。

## 最终原始验收终态

| 实际门禁 | 当前真实结果 |
|---|---|
| 338 个 CPU/Jest suite | 43 个原 8-suite batch 全部自然返回，338/338 唯一 suite 与实际发现和冻结一致；4,982 断言中 4,979 PASS、3 FAIL、0 skip，进程自然退出 1，completed=true / partial=false。失败只有原严格 Gallery frozen 条件（215=196+19 draft）、当期 stable 证据链条件、完整 78 三浏览器条件。所有新功能相关 suite 自然通过，不降低旧门槛。 |
| 当前实际浏览器 | Chromium158 原26/26 PASS，自然0；WebKit26.5 原26/26 PASS，自然0。两独立原始 scope 各 subset=true / completed=false；全部52合同检查 true、前后1096 source exact、54原图SHA256实核。Firefox 未在本候选重复无效环境（此前有真实 headed 无 DISPLAY / headless WEBGL2_REQUIRED RED），不是78/78。 |
| 当前完整格式检查 | `npm run format:check` 自然1，21项 JSON：8原始 evidence、1 必须原始 vendor bytes、12 editable metadata/effect。真实 Prettier dry-run 全21 JSON语义相同，但未篡改原始 evidence/vendor，未改冻结源码或弱化格式门禁；12 editable 可后续集中格式化并重采受影响入口/源指纹，不把历史截图重新标为新源。源/工具/test/examples/docs的 `git diff --check` 0。 |
| 原生 G07 rich50 | 当前同源实际.9474458006081801 < .95，FAIL。67=.958875445849673，PASS。真正内核采样错误已修，100原图逐字节保持。不继续任意锐化/改变构图、ROI和验收像素。 |
| 冻结身份 | 所有最终运行结束后再次读取检查完整7,685 source / 79 artifact，errors=[]（11:36 构建正式冻结起至整个测试结束无漂移）。 |

全部 CPU 原始数据、实际截图（私有持久证据）、正式79个生成物、实际最终 npm tarball、标准与七入口安装包原始日志、失败首因均已有独立可恢复存档。GitHub source commit 与随后真实已生成的 build/ 及 counter 一致恢复，不把证据附加 commit 声称是另一轮重新编译。当前原始基线完整保留。**G15 以及整体工程签收仍 FAIL/NOT_RUN 的原始条件必须保留；不得自动合并、部署、发布或擅自增加 PR 名额。**
