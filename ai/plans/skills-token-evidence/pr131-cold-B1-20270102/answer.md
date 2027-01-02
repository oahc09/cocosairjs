# B1 独立诊断：场景亮度不符合预期，方向光无阴影

**结论：先核对光照计量单位和 HDR/LDR 曝光，再确定真正生效的主方向光，最后逐一检查全局、灯光、投射物和接收物的阴影开关及支持范围。** 不要仅凭属性写入、类型声明或调大光强就认定当前场景渲染正常。

## 1. 亮度：单位、曝光、有效灯光

依据 `skills/cocosair-rendering/references/lighting-units.md`：

- `DirectionalLight.illuminance` 是照度，HDR 单位 Lux（lx），默认 65000；HDR 写入 UBO 时乘 `camera.exposure`，LDR 使用 `illuminanceLDR` 直接值，不再次乘曝光。`Ambient.skyIllum` 同样在 HDR 乘曝光，LDR 直接取 `skyIllumLDR`。先确认实际 `pipelineSceneData.isHDR`，因为 `illuminance` getter 根据 HDR/LDR 选不同的存储槽；切换模式时不要把相同数字当成同等视觉亮度。标准曝光 `1.0 / 38400.0`，方向光的组件 LDR 默认 `65000 * standardExposureValue`。
- Point / Sphere / Spot 局部光使用 `luminousFlux`（光通量，lm）或 `luminance`（亮度，cd/m²/nit），默认 `PhotometricTerm.LUMINOUS_FLUX`；不要把方向光 lx 直接当作局部光 lm 或 nit。HDR `luminousFlux` setter 除以 `nt2lm(size) = 4 * PI * PI * size * size` 转换为 luminance；Point 使用 size=1.0，Sphere/Spot 使用自身 `_size`（默认 0.15）。HDR 局部光 UBO 为 `luminance * camera.exposure * standardLightMeterScale`，标准计量缩放 10000.0 对三类局部光都适用；LDR setter 直接储存 LDR scalar，UBO 取 `luminanceLDR`，不重复乘曝光或 10000。另检查 range、Spot 的 angle/attenuation、颜色温度和材质。`Light.color` 必须是 `Color` 对象且 RGB 为 0..255，内部才除以 255；传错类型会报 `AIR_E_LIGHT_TYPE`。
- legacy forward 普通方向光只有一个 `renderScene.mainLight` 真正参与照明及方向光阴影。第二盏普通方向光不是叠加填充光，可能出现 `[AIR_W_DIRECTIONAL_LIGHT_LIMIT]`。使用 `inspectAirDirectionalLights(scene)`，确认 `status: 'available'`、`mainLight`、`lights[].effective` 和 `ordinaryDirectionalCapacity: 1`；最后激活的普通方向光成为实际 mainLight（见 `quick-start.md`）。检查目标灯是否真正有效以及光照方向。需要独立补光可考虑 Point/Sphere/Spot 的合适单位与范围；custom pipeline/ranged directional 不属于该 ordinary mainLight 合同。

## 2. 阴影支持条件（默认 WebGL2 legacy pipeline）

依据 `skills/cocosair-rendering/references/shadow-matrix.md`：

| 灯光 | Planar | ShadowMap |
| --- | --- | --- |
| main DirectionalLight | 按主灯方向投影到单一平面 | 支持，fixed-area 或 CSM（需 CSM supported） |
| SpotLight | 不支持 | `shadowEnabled` 时有支持路径，但历史该轮没有单独采样验证 |
| PointLight | 不支持 | 不支持（`AIR_SHADOW_POINT_UNSUPPORTED`），不能拿 Spot 运行结果替代 |
| SphereLight | 不支持 | 默认无 sphere shadow 路径 |
| RangedDirectionalLight | 非主灯投影源 | 无默认主灯阴影合同 |
| Ambient | 无 | 无 |

Planar 原生路径存在，但历史 ROI 未得到可判定像素变化（`AIR_SHADOW_PLANAR_ROI_NOT_VERIFIED`），并非已验证通过；检查投影平面 normal、distance、planeBias、投影范围和主灯方向。Spot 有 ShadowFlow 收集路径，但 `AIR_SHADOW_SPOT_RUNTIME_NOT_SAMPLED`。ShadowFlow 的 Spot 数量受 `shadowInfo.maxReceived` 限制（默认4）。

## 3. 逐个排查开关和几何条件

ShadowMap 配置（`skills/cocosair-rendering/SKILL.md`、`references/shadow-matrix.md`、`references/quick-start.md`）：

1. `scene.globals.shadows.enabled = true`（全局默认 false）。
2. `scene.globals.shadows.type = 1`，即 `ShadowType.ShadowMap`；Planar=0，内部 none=2，勿假设默认值或将内部状态当公开枚举；`ShadowType` 不属于此文档观察的 bundle 顶层 export。ShadowFlow 如果全局 disabled 或 type 不是 ShadowMap 就提前返回。
3. 真正的主方向光 `light.shadowEnabled = true`（默认 false）。只打开非 mainLight 不会产生主方向光 ShadowMap。
4. 投射者 `caster.shadowCastingMode = MeshRenderer.ShadowCastingMode.ON`（默认 OFF）；接收者 `receiver.receiveShadow = true`。投射物和接收物应当有真实几何、有效 bounds、激活并处于可见层，方向阴影剔除会跳过无有效 bounds 的模型。核对接收材质的实际光照/阴影表现，例如使用文档 Quick Start 的 `builtin-standard`。

其次核对主灯 shadowDistance（默认50，最大2000）、shadowInvisibleOcclusionRange（默认200）、相机和阴影覆盖范围；fixed-area `shadowFixedArea = true` 时核对 `shadowNear`、`shadowFar`、`shadowOrthoSize`（默认 0.1、10、5），否则按实际 CSM 和摄像机覆盖检查。默认 `csmLevel = LEVEL_4`；`csmLevel > LEVEL_1` 且 `csmSupported` 才进入 CSM。`shadowSaturation` 默认1；检查 PCF（HARD、SOFT 等）、`shadowBias`（默认0.00001）、`shadowNormalBias`（默认0），避免偏移过大或饱和度过低使阴影不可见。场景全局 shadow map 默认为1024×1024。注意字段在渲染场景 light 建立后才直接传播至 native light，创建时序也要核对。

## 4. 验证，而非假定成功

用同一相机和曝光构造主方向光、悬空 box 和可接收的地面，记录 HDR/LDR、`inspectAirDirectionalLights(scene)`、全部开关和 shadowDistance；逐一切换全局 enabled、主灯 shadowEnabled、caster casting mode、receiver receiveShadow，对比相同 ROI 的亮度/阴影像素，检查灯光方向与 bounds。只应在当前候选、实际 WebGL2 运行并有可辨别像素差之后才报告 PASS。文档给出的主光 ShadowMap 浏览器像素依据仅限历史 `examples/campfire-night/` 固定场景及当时 fingerprint；Planar、Spot 上述历史证据不完整。源代码导出、bundle 可达、配置成功不是当前场景运行证明（`skills/cocosair/SKILL.md`）。本次仅阅读冻结文档，未执行源码或实际场景，不宣称运行已验证。
