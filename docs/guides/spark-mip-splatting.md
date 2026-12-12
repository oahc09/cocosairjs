# Spark Mip-Splatting 与深度策略（D10-05）

## 审计结论

冻结上游 Spark 2.3.1 的 `splatVertex` shader 已经实现 Mip-Splatting 等价低通，
AIR 不重写该算法：

- 投影 2D 协方差 Σ 的对角加屏幕空间核：`a/d += blurAmount`（默认 `0.3` 设备像素²，
  σ≈0.55px），即 Σ′ = Σ + σ²I；
- 能量补偿：`alpha *= sqrt(detOrig / det)`，远距离小泼溅变宽的同时峰值降低，
  ROI 总亮度近似守恒；
- `preBlurAmount`（默认 `0`）加在 `detOrig` 计算之前，用于匹配非抗混叠训练的资产。

D10-05 的 AIR 增量是工程边界：类型化选项、非法值拒绝、训练模式显式声明、
DPR 单位换算、深度策略明示与 CPU 参考实现（`src/air/spark/mip-splatting.ts`，
从独立 Spark 模块导出）。**不传任何选项时行为与上游逐值一致，默认视觉不变。**

## 用法

```ts
import { resolveSparkMipSplatting } from './spark.module.js';

// 未知训练方式：保持上游默认，不猜测 metadata（parser 不读抗混叠标记）
const mip = resolveSparkMipSplatting();
// 显式声明非抗混叠训练：preBlur 默认取 blurAmount
const standard = resolveSparkMipSplatting({ trainingMode: 'standard' });
// 以 CSS 像素 σ 表达（DPR 变化时保持视觉一致）
const bySigma = resolveSparkMipSplatting({ sigmaCssPixels: 0.55, devicePixelRatio: 2 });

const layer = new CocosSparkLayer({
    cc,
    app,
    camera,
    sparkOptions: { blurAmount: mip.blurAmount, preBlurAmount: mip.preBlurAmount },
});
```

`blurAmount: 0` 关闭低通（对照实验用；远距离会出现明显闪烁/亮度跳变）。
NaN、负数、非数字的 `blurAmount/preBlurAmount` 经 `CocosSparkLayer` 构造时显式抛错，
不再静默污染协方差行列式。

示例 `examples/spark-splats` 支持 `?blur=<number>` 查询参数做近/远对照，默认不带参数
即上游默认。

## 量化证据（CPU 模型，headless）

`test/smoke/spark-mip-splatting.test.ts` 以像素中心点采样模拟单个各向同性泼溅在
相机慢移（16 个亚像素偏移）下的 ROI 亮度：

| 投影 σ       | 低通      | 时域相对标准差 | ROI 平均亮度                 |
| ------------ | --------- | -------------- | ---------------------------- |
| 0.25px（远） | 关        | 0.6108         | 0.3983                       |
| 0.25px（远） | 开（0.3） | 0.0016         | 0.3927                       |
| 3px（近）    | 开/关     | <0.01          | 偏差 ≤5%（实测约 1.4% 量级） |

远距离时域误差降低远超计划推荐的 20%，平均亮度偏差约 1.4%（≤5%）。
这是 CPU 点采样模型证据，不是真实 GPU/真机帧证据；真实场景的排序时间、GPU 时间
与 Mesh 遮挡像素对照需在有物理 GPU 的环境复测（BLOCKED）。

## 深度一致性

- 策略（`SPARK_DEPTH_POLICY`）：`depthTest=true`、`depthWrite=false`、径向距离排序、
  透明混合。`CocosSparkLayer` 在原生相机之后复用同一 framebuffer 的 color/depth
  附件绘制，因此先绘制的不透明 Mesh 深度可遮挡其后的泼溅；泼溅不写深度，
  泼溅之间靠排序而非深度缓冲解决遮挡。
- **Reverse-Z 不支持**：投影、清深度、深度比较全链均无 Reverse-Z 路径。
  `sparkOptions` 传 `reverseZ/reverseDepth: true` 会在构造时明确抛错，不静默降级。
- 软排序/透明深度与普通不透明遮挡是两种语义：非边缘采样点的 Mesh 遮挡以深度
  测试为准，泼溅间半透明叠加顺序以径向排序为准。

## 兼容限制

- 资产格式与 metadata：上游 parser（PLY/SPZ/KSPLAT 等）不暴露抗混叠训练标记，
  AIR 不猜测；训练方式只能由调用方显式声明。
- `blurAmount` 单位是设备像素²；同一 CSS 尺寸下 DPR 升高时，若要保持 CSS 空间
  σ 不变，须按 DPR² 放大（`sparkBlurAmountForSigma`）。
- 本层不改变排序、LOD、资产加载与发布边界；Spark 仍是独立可选模块，
  不进默认 bundle 与根导出面。
