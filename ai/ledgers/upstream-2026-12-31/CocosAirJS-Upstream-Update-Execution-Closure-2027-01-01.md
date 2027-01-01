# CocosAirJS 12 月 31 日更新计划：开发交付与验收收口（2027-01-01）

## 1. 结论

**已有实质引擎开发、12 个可运行案例和稳定可复验候选；但原任务书的“开发完成”和“工程验收完成”尚不能全项签收。** 本次并非报告式分析：源码、真实浏览器运行、失败→修复→复验、测量证据、资源释放和正式打包均已落实。当前建议保留一个工程评审候选；若用户同意先评审工程实体，可在释放 PR 名额后提交**仍标明未签收的草稿 PR**，不能宣称 G00–G15 全部通过。没有自动合入、发布或手动 Actions。

- 实施分支：`feat/upstream-update-2026-12-31`。
- 最新真实工程候选：`62f5a119d204f604f6caf45ecdfe20bfed582423`，tree `8090844af15bfae92fa10958a9afab97183fd575`。原任务 22/22 来源映射、16 包逐条处置、12/12 案例均有实际可运行入口；所有正式签收与未验边界分别列出。
- 真正完整原库存：8-suite×41 批、327/327 独立 suite，4873 断言中 4870 通过、3 失败、0 skip（自然退出1，completed=true/partial=false），冻结 `634c9708`；最新仅案例、证据和工具增量不把这份历史结果说成最新全量通过。
- 真实编译 dev/min/dts 在 `7ca950d1` 完整构建0；最终代码引擎输入逐项不变，实际 compiler map 1092/1090、79 artifacts 字节等效。此前新 tarball fresh SHA 7d675156c740f0899645d0539c64999e0d3274333e268971b71f7b7b542ebafd，实际 TS4.9.5/5.9.3、原生 WebGPU 类型、7消费模式和三次固定任务12/12。最终仍是同一组真实编译字节，不声称重新编译。
- 当前审计 215 个例（196 frozen / 19 draft），4823 API evidence 0漂移、0脱离、0错误，历史11,496 API units完整保留，总12,391、required1,268不变。六个新增资源生命周期缺口已按真正运行修复，严格审计 497→491 条 fail（剩余稳定示例全量当期证据/原 promotion/资源摘要不足），未强行晋级。
- 真实官方 Chromium158 和 WebKit26.5 26+26＝52/52 支持合同原始结果（`7ca950d1`）；Firefox153 headed 26 NOT_RUN，实际 headless startup WEBGL2_REQUIRED 失败，非78/78；硬件缺失不能用软件GPU替代。

## 2. 原16包实际交付及剩余边界

下列“源码/软件实证”仅表示特定功能切片确实存在且验证，**不表示整行 G 合同签收**。对于“尚无完整正向验证”的功能，不据现有接口名字猜测支持。

| 工作包 | 已实际开发/回归 | 真正功能/工程未收齐，以及非实现验收边界 |
|---|---|---|
| U00 来源与基线 | 22/22 处置、53/56 来源固定 commit、已保护基线/Golden、固定 cocos4 557b06f7 provenance、实际候选指纹与4 ownership ADR | 三个辅助来源/原文细节 UNKNOWN；独立审核未签。 |
| U01 参考版本治理 | 隔离 r186.1/r187/r188 真实包与8个失效import对照，可信正常 glTF 实际渲染；历史参考未改 | 全部正常 fixture/迁移诊断矩阵及同任务两引擎独立合同未完整。未核实 CVE 适用性，不声称安全修复。 |
| U02 Shader/异步准备 | AssetBank 3 RED→36、Draco 2 RED→21；原生粒子3 compute+2 render、共享key/订阅取消/重试/真实GPU编译失败、首帧，20/100/200 GLSL native variants | 通用 Worker→所有材质/透明双面/深度/阴影/多Pass的一致 ready 服务尚未完整集成或逐场景证实；Firefox、物理首帧P95≥15%待实测。 |
| U03 纹理更新共享 | 压缩格式6 RED→8、14原子范围错误→92；8×1024²原生整32MiB逐字节、单层4MiB；两backend多mip/3D/不同sampler、100×2交接与独立场景材质释放 | 一般 descriptor/device-generation组合和全部格式/移动路径、真实P95未完全验证；skipBindGroups仅研究思路，非必须通用新优化。 |
| U04 Mesh/恢复 | 65535 dynamic draw0→5406；同Mesh layout属性增删，外部Buffer generation/UBO6/6、独立position/normal/tangent morph原生、实际WebGL context loss/restore与WebGPU device destroy→新文档recipe、三区hash一致； mixed HDR/UNORM PSO修复4/4 | 完整所有布局/cache/多设备恢复组合未签；已验证恢复不是WebGPU透明原位恢复。 |
| U05 输入/Mask | Node18 RED→47，nested Mask active动态加入真实触摸漏洞，两backend12 profile 324观测正确、CSS偏移/缩放24/24、双触点取消/新scene新手势；364×384和原竖屏 | 全部真实机、组合回调重入与缓存开关性能未完整签；不是仅静态示例。 |
| U06 相机深度与AO | 每camera一深度writer，A四AO/B/UI/display0，真实双端20态；mask颜色/深度3200像素，阴影相同投影morph错误4096→0，16 native；既有Pass表达方案与ADR | 一般skinning/非同投影视角CSM/outline组合和独立P2评审未完成；物理未验。 |
| U07 GI/TAAU | 526 GPU rays SH max5.59012e-6≤1e-4，渐进baker与实际PBR；原生时域/双端/反遮挡与UI独立，自动rigid13 cases /36 frames，快速旋转<.022px；组合63节点、真反射/蒸汽/焦散/原生UI、actual oblique/refraction/HDR修复 | 一般自动skinned/morph变化向量、动态灯/次级反弹/发光输入非完整生产支持；rich67静态core=.955993通过，rich50=.909096真实FAIL（固定.95）、实际运动尾迹完整协议及真机时间未达签收。原简单版50通过不替代rich失败。 |
| U08 Blur/Glow | WebGL2 native Gaussian21→11、45→23，透明/边界/线性HDR，31/31；实际稀疏543600→16549覆盖像素，local/full等图、密集/alpha安全回退 | WebGPU Gaussian明确不支持，未假装双端；物理60warm+300×3，P95≥15%、Adreno/Mali待验。 |
| U09 等值面 | indexed MarchingCubes真Mesh、滚动cache/边共享/空网格恢复，双端38/38；100 resolution实际upload calls4199→10。16交错CPU样本64/100 P95下降69.5%/64.1%（独立dense reference） | 未达到全硬件端到端时间/上传成本协议；GPU Compute为可选研究，当前CPU求解/GPU绘制，不称GPU求解。 |
| U10 GPU体积粒子 | 1k/10k/50k、1/2/4 fields、Beer–Lambert最大误差.0554%，opaque2431/2431；实际WebGPU smoke/fire/fog与真实WebGL2 billboard降级，6 controlled+6 autoplay、resize/clear/GPU释放 | 相交独立体积按顺序合成，不是联合密度求解；硬件720p/1080p/背屏预算未测。 |
| U11 物理材质 | 双backend各向异性/direct GGX/POM/retro/每灯不可变IOR，16真实native IOR行为、两灯半精度误差有独立oracle；uniform cube IBL opt-in白炉288/288=1，旧默认288/288 exact，direct8 exact；EX09真实material lab | 独立fuzz、任意非均匀环境/clearcoat等层间能量、完整光谱/2D env/IBL probe等组合未完善或未完成数值验收；明确支持范围不凭HDR曝光凑白炉。 |
| U12 透射 | #114原独立修复已合入；mixed opaque slot0→870、peer同图，native Legacy/Custom真实dual camera，10/100玻璃、capture2→1→0、clone/rebind/外部材质还原；实际EX10 S25 35资源 | WebGPU deferred transmission明确尚不支持；Custom ordinary point light black witness仍真实RED（非本次 mixed filter引入，未修）；全光学组合/物理耗时未签。 |
| U13 KTX2/ASTC/法线 | 合法KTX2样本24、28 native组合108读回、真实 standalone .astc、glTF RG/BC5 UNORM/SNORM 40/40，max角误差.3178°、sRGB/data/alpha/规范specular组合精确 | 完整资产失败组合与真实移动压缩能力、支持/不支持矩阵未签；不支持不默默降级。 |
| U14 ESM/验证 | 实际 dev/min tarball、ESM/声明/exports/TS4.9/5.9、实际7种标准/min/CSP/Vite、3次固定消费者12/12；真实timeout/cancel/404/driver Shader失败、不提前截，runner pilot ADR保留Jest | 独立 reference-engine vs 实际 Agent 同任务生成/隔离、至少3次完整对照及原Agent验收未完成；可信固定消费者不代表独立Agent cohort。 |
| U15 统一验收 | 原CPU全327/4873实际完整，最新source/artifacts等效、六例实际资源修复、当期官方监督器单例真实记录及原失败保留 | 严格整站、三浏览器、physical、Agent Gate、独立签收和主线合入后复验均未完成，不宣布 G15 PASS。 |

## 3. 12 个实际可运行案例

EX01 shader loading 20/100/200 与 GPU PSO；EX02 layered texture/array/volume/share；EX03 dynamic mesh recovery；EX04 back-screen nested mask；EX05 camera depth/AO；EX06 sparse/dense Gaussian/Glow；EX07 metaball；EX08 smoke/fire/fog；EX09 physical material lab；EX10 shared transmission；EX11 original sunlit water；EX12 实际 tarball ESM consumer。入口见原任务 `ai/ledgers/upstream-2026-12-31/example-closure-2027-01-01.md`；所有新增 Gallery 页面保持 draft。

六个实际资源合同原生证据：EX01 GL2持有46/GPU6；EX03双端15；EX05双端5；EX09 GL2 75/GPU51；EX10 Legacy/Custom each35；EX11双端82。均真实走标准helper两次 update/draw→原对象资源失效或即时GPU release predicate→新有效对象→可见重挂，泄漏0、正常复位与终态。EX11 GPU平稳普通24帧的重挂前后coreSSIM .9577745、短400ms .9446304原始失败保留，不把重挂对照误当50%画质验收。

最新正式有界监督器（完整210例/211 session冻结中的6例真实subset，未发布为canonical）：EX05 strict admission PASS，held5，原生更新释放[126,127]→重取[129,130]；EX01/EX03实际 start custody deadline，EX09/EX10/EX11实际 closing-health/custody rejected。旧EX03/10直接模块import路径导致trace-bypass真实RED；4个入口改用HTML既有`cocosair` importmap，生产映射同一SDK，不改trace、健康、超时或安全规则。最新official不再trace-bypass，仍须独立监督证据。真实普通native测试与官方 admission 是两种不同证据。不能因可见画面且资源正确就把监督系统FAIL写成PASS。

## 4. 当前严格失败及下一步

1. 原全量CPU严格失败三断言，保留当期数字与原文：`smoke-29-examples-spec.test.ts:71` 19 draft未全冻结；line91历史稳定例没有真实当期全量证据/元数据；`smoke-30-v12-regression.test.ts:618` 要求三浏览器完整78/78。修复了6个新S25缺项，现491条历史证据缺失非六例功能缺陷，仍需按真正全Gallery campaign验证/合法晋级。
2. 物理GPU/Linux/Windows真实WebGPU及Android Adreno/Mali，364×384背屏/竖屏/1080p、60warm+300帧×3，性能p50/p95/温控/功耗/资源，当前无物理设备；不得使用SwiftShader像真机，不填未测的帧率。
3. 明确代码/产品后续优先级：U02一般多pass readiness；U11分层/非均匀环境/独立fuzz光学；U12 WebGPU deferred及Custom ordinary point-light；U07 rich50/不同几何运动；U14真正隔离的独立双引擎Agent合同；这些不能仅归为设备。先按用户验收范围选择工程评审草稿或完整继续实施。
4. 当前待审PR cap由主任务核准，用户原授权为开发完成后提交PR，没有自动合并。实际切片并不等于整个开发任务完成。最终仍需用户确认释放旧PR名额、是否接受明确未签收的工程草稿或继续等待全技术与设备验收。

## 5. 可复验交付物

- 原分支及 `ai/ledgers/upstream-2026-12-31/`：22/16/12状态、源映射、错误首因、每次 native/CPU 失败及成功原始证据。
- 原始327套41批完整CPU实测与冻结路径hash，正式候选Shader/Browser/PBR/物理材质/示例staging/native生命周期证据均已保存。最终受影响门禁和普通原生页面alias复验结果见以下附录。

## 6. 最终实际验收附录（09:37，北京时间）

最新候选 `62f5a119`：

| 检查 | 实际终态 |
|---|---|
| Source/SDK 身份 | 官方 snapshot digest 8259120f6c91f7f30ccb17dd05416666be8d1664556077915219aa7020a8fa43，7386 source entries。对前一完整CPU候选634c9708严格比较仅119个例/证据/验证工具输入有变，79 artifact bytes逐项相同；49 required，独立 snapshot.validate errors=[]。原 dev/min 实际编译源绑定1092/1090。 |
| 类型、provenance、web依赖 | TypeScript exit0；上游固定557b06f7、file-map 1434 rows/371 modified、PASS；web-only reachable1288/PASS；原 gate validator单测51/51，0 skip。 |
| 真实 npm pack | 本次fresh tarball SHA256 7d675156c740f0899645d0539c64999e0d3274333e268971b71f7b7b542ebafd，与前一真实安装测试产物逐字节相同，非再次编译。 |
| 最新原四组受影响测试 | 4套73断言，70 PASS、3 FAIL、0 skip，自然exit1。generated-source-maps、真实Gallery workspace整套PASS；仍只有原 smoke29两个严格Gallery条件与 smoke30三个浏览器条件FAIL，无新增失败。全量327套的实际记录依然来自634c9708，不将它冒称本SKU全部重新运行。 |
| 三个变动import的真实原生后端 | EX01 10 modes/24原图、EX03 GL2/GPU 2 rows/22原图、EX10 Legacy/Custom 2 rows/28原图，三个原入口均自然0，实际source1092、SDK 8ebc781f；实际资源释放/重新挂接及原交互仍通过。此为普通原生回归；监督 admission 另列，不以此代替。 |
| 官方有界监督器 subset | cohort冻结ID 5903e845e7f39c21e42734cc2c1094d35c21196bd90ab958c5c3485d7dc9b9a2；完整scope210例/211 session，本次6例均实际尝试。EX05唯一 strict admitted PASS；EX01/03 start barrier deadline，EX09/10/11 closing-health-failed，5个未通过。所有实际owned process回收观察仍记录，不把监督系统关闭异常当作功能合格。未降低健康/超时/安全门槛，停止重复同一失败。 |
| 旧三浏览器合同匹配 | 所有26旧合同页面目录（包括全部实际本地资产）、共有文件、七runner/contract/SDK指纹与真实7ca执行输入逐字节相同。引用历史52实测有identity证明，不宣称新跑52次或完整78；Firefox真实失败仍保留。 |

最新候选回执与完整旧监督尝试、最新监督尝试、真实4套原Jest报告、74份新原生截图、same-byte冻结JSON/包收据、TypeScript/provider及全套详细日志均保留机器可读原文。最终工程候选仍未开PR；后续取用户明确决定（待审上限与是否允许明确未签收草稿）再行动。任何正式发布均须原主线独立验收。
