# Normal Prepass + SSGI 原型（D10-04）

独立可选原型，**不改变默认渲染、不导出到 `src/air/index.ts`、不是正式公共 API**。
实现位于 `src/air/rendering/ssgi-prototype.ts`（纯 CPU 参考 + GLSL 片段字符串），
回归在 `test/smoke/ssgi-prototype.test.ts`（R11–R14）。正式公共 API / 默认启用须另行批准。

屏幕空间 GI 只能看到屏幕内辐射：离屏与被遮挡的发光体不贡献，圆盘内薄遮挡物
无可见性射线会漏光。它不是完整 GI，不得包装成完整全局光照。

## 审计结论（现有合同）

| 面                                        | 现状                                                                                                                                                                                                         | 对 SSGI 的约束                                                                                                                                                        |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MRT（`mrt-options.ts` / `mrt-target.ts`） | `createAirMRTTarget` 管理附件/Framebuffer/resize；颜色格式白名单 `RGBA8/SRGB8_A8/RGBA16F/RGBA32F/RG16F/R32UI/R32I`，深度仅 `Format.DEPTH/DEPTH_STENCIL`，尺寸为 backing 像素                                 | `gfx.Format` 里有 `RG8/R16F` 但不在 MRT 白名单：8-bit 八面体法线只能骑 `RGBA8`（RG=八面体，B=roughness，A=有效性）；高精度对照用 `RG16F`（八面体）或 `RGBA16F`（xyz） |
| Post（`post-process.ts`）                 | 线性 `RGBA16F` 捕获 → Bloom → 曝光/tonemap → 一次显示编码；无 SSGI/SSR/法线通道                                                                                                                              | SSGI 在线性辐射空间、tonemap 之前合成；曝光只在输出端作用一次                                                                                                         |
| Screen pass（`screen-pass.ts`）           | 单颜色全屏 effect，`depthFormat: 'none' \| 'depth24-stencil8'`                                                                                                                                               | 未来 GPU 接入可借它做 gather/composite，但多附件输入需自行绑定                                                                                                        |
| TAA（`builtin/taa-depth-clamp.ts`）       | 冻结 WebGL2 effect 补丁；历史由深度 + 上一帧 view-projection 重投影；clip `w<=0`、离屏、NaN/Inf 拒绝；深度容差 `max(0.01, 1.5%·eyeDepth)`；刚体运动用矩形掩码拒绝（`taa-rigid-motion.ts`），无 velocity 附件 | SSGI 历史沿用同一拒绝规则与深度容差，但用**独立历史缓冲**，不与 TAA 共用；velocity 附件可选（静态/刚体场景靠深度重投影）                                              |
| SSR                                       | `src/air/rendering` 内无 SSR 实现/历史                                                                                                                                                                       | 无共存冲突，也无可复用历史；镜面反射不在本原型范围                                                                                                                    |

## 原型内容

- **轻量 prepass 描述/校验** `describeSSGIPrepass`：只写几何（法线/roughness/有效性
  - 深度），不做材质光照、不含透明物；返回附件格式、逻辑字节、clear 值与布局说明，
    可直接映射到 `AirMRTOptions.colorAttachments`（格式名为 `gfx.Format` 的键）。
- **法线编码 A/B** `measureSSGINormalError`：8192 点 Fibonacci 球面对照精确法线。
- **单次反弹** `gatherSSGIOnce`：抖动黄金角螺旋圆盘采样，权重为接收/发射余弦项
  除以距离平方，归一化加小地板项；`indirect = albedo · strength · 加权平均`，
  `strength<1`、albedo≤1、逐通道 `energyCap` 钳制，能量有界。
- **多次反弹** `iterateSSGIBounces`：不动点迭代 `total ← direct + gather(total)`，
  第 1 次迭代即单反弹；压缩映射保证残差几何衰减。
- **时域历史** `SSGIPrototype`：`off/single/multi` 切换（切换即清历史）；
  重投影（相机像素位移 + 可选逐像素 velocity，CPU 侧对应深度重投影）；
  有效性掩码 = 界内 + 历史有效 + 深度容差（TAA 规则）+ 法线一致；
  首帧/resize/cut/reset 无历史；无效像素 α=1 直接用本帧估计；
  α 下限 `1/maxHistoryFrames`（默认 32）防无限累积。
- **合成场景** `createSSGIIndoorScene`：红/绿侧墙、暖色地板、发光天花灯带、
  中性后墙、彩色球池（球面法线）、可选中央遮挡盒；线性辐射、tonemap 前。
- **GLSL 片段** `SSGI_PREPASS_FRAGMENT_GLSL` / `SSGI_GATHER_FRAGMENT_GLSL`：
  供未来 GPU 接入的源码字符串，**未接默认管线**，uniform/sampler 名为
  占位，接入时须经 `AirMRTTarget`/screen-pass 绑定并做真实 GPU 验证。
  八面体编码坐标跨折叠边界不能直接插值：两个有效负极 texel 混合后可能变成正极，
  有效位也会被混合。中心和圆盘采样均读取单个 level-0 法线 texel，不受绑定的过滤模式影响；
  这不改变辐射、深度或历史采样，接入方仍须保证输入的像素坐标和深度对齐。
  逐像素拒绝历史时，接入方应在**当前帧像素坐标**生成有效性掩码（已考虑重投影后的历史深度、
  法线和有效性），把 `validityMask` 的 0/1 扩展为同尺寸线性 RGBA8 的 R 字节 0/255，
  绑定到 `u_historyValidity` 并设置 `u_useHistoryValidity=true`。着色器不会对掩码进行历史位移，
  只有历史颜色使用 `u_cameraShiftUv`；越界历史、尺寸不符的掩码和无效像素都直接使用本帧估计。
  `u_historyAlpha` 是本帧估计的权重（首帧、cut 或 resize 时设为 1）；若未接入掩码，
  `u_useHistoryValidity` 默认关闭，只保留整帧权重和越界检查。

```ts
import { createSSGIIndoorScene, SSGIPrototype } from '../src/air/rendering/ssgi-prototype';

const ssgi = new SSGIPrototype({ mode: 'multi', bounces: 3, samples: 16, radiusPixels: 24 });
const frame = ssgi.frame(createSSGIIndoorScene(48, 36), { cameraShiftPixels: [0, 0] });
// frame.composite = direct + indirect（线性，tonemap 前）
// frame.validityMask / historyUsedFraction 说明本帧历史接受情况
ssgi.setMode('off'); // 无 GI；切换模式自动清历史
```

## 量化证据（CPU 参考，48×36 合成 G-buffer，确定性 seed）

`npx jest test/smoke/ssgi-prototype.test.ts`，7/7 通过。

| 项                           | 实测                                                                                                                                            | 目标/判据            |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| R11 静止收敛（multi，64 帧） | 复合亮度帧 1/8/32/64 = 0.81524/0.82303/0.82322/0.82284；最后 8 帧最大变化 **0.0224%**                                                           | ≤1% ✅               |
| R11 无/单/多反弹             | 复合亮度 0.53016 / 0.70866 / 0.82893；间接亮度单 0.17850、多（4 次）0.29877                                                                     | off<single<multi ✅  |
| R11 彩色反弹方向             | 后墙靠红墙侧间接 RGB 0.666/0.337/0.295（R>G）；靠绿墙侧 0.381/0.480/0.193（G>R）                                                                | 方向正确 ✅          |
| R11 多反弹残差               | 0.1643→0.0686→0.0282→0.0124→0.00557→0.00255（逐次严格下降）                                                                                     | 压缩收敛 ✅          |
| R12 历史污染                 | cut/大位移/resize/reset 后与全新首帧逐值相等、历史使用率 0；小位移 2px 历史使用率 ∈(0.5,1)                                                      | 无跨相机污染 ✅      |
| R12 遮挡解除                 | 移除遮挡盒后 168 个揭示像素有效性掩码全 0 且与全新帧逐值相等；整体历史使用率 0.903                                                              | disocclusion 拒绝 ✅ |
| R14 首帧/数值                | 首帧历史使用率 0、掩码全 0；single/multi 连续帧无 NaN/Inf，间接 ∈[0, energyCap]；背景像素（valid=0、depth=+∞）间接为 0 且有限；NaN 输入显式抛错 | ✅                   |

法线编码误差（8192 方向，角度）：

| 编码                 | 附件                           | 平均    | p95     | 最大    |
| -------------------- | ------------------------------ | ------- | ------- | ------- |
| oct8（八面体 8-bit） | RGBA8（B=roughness，A=有效性） | 0.3357° | 0.6297° | 0.9036° |
| rgb8（xyz 8-bit）    | RGBA8（A=有效性）              | 0.1699° | 0.2837° | 0.3665° |
| rg16f-oct            | RG16F（有效性靠深度）          | 0.0296° | 0.0624° | 0.1051° |
| rgba16f              | RGBA16F                        | 0.0063° | 0.0136° | 0.0198° |

取舍：同为 RGBA8 4B/px，rgb8 用三通道存法线、误差约 oct8 的一半；oct8 的价值是
腾出 B 通道放 roughness。两者最大误差都 <1°，对 diffuse 间接光足够；高光/SSR 类
用途应选 rg16f-oct 或 rgba16f。prepass 逻辑字节（含 DEPTH24 4B/px）：
oct8/rgb8/rg16f-oct 为 8B/px（1080p 约 15.82MiB），rgba16f 或加 velocity 为
12B/px。字节数为逻辑值，驱动 padding 不可观测。

## BLOCKED / 未验证

- **真实 GPU 时间与带宽**：无 GPU 接入，prepass/gather 的 GPU elapsed、附件实际
  外存读写、移动 TBDR 影响均未测，不得宣称性能收益。
- **GLSL 集成未验证**：独立 WebGL2/SwiftShader 双像素读回只验证历史混合与越界，
  未接入 Cocos effect 系统，也不代表物理 GPU 或 WebGPU 路径（WGSL、storage 格式）通过。
- **真实场景接入**：无示例场景、无第 1/8/32/64 帧截图对照；合成 G-buffer 的
  位置/法线是程序化近似，不代表引擎 Forward 管线输出。
- **透明物/离屏贡献/薄遮挡漏光**：原型明确排除或已知限制，接入前须定策略。
