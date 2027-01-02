# WebGPU 二维逆傅里叶波场

[独立配方](./index.ts) 接收应用提供的复数频谱，在现有 AIR WebGPU 设备上执行两维 radix-2 IFFT，输出周期高度和法线纹理。它适合水面顶点位移及法线采样。应用负责生成和演化频谱、配置相机与水面材质。此入口不初始化第二台设备，默认 WebGL2 应用无需引入它。

## 使用

按 [WebGPU 部署指南](../../../docs/guides/webgpu.md) 初始化 `renderer: 'webgpu'`。下面的 `target` 是应用已有的 `createAirWebGPURenderTarget` 返回值，`device` 是其公开属性。示例从仓库根目录导入。

```ts
import { createWaveField } from './tools/recipes/wave-field/index.js';

const size = 128;
const field = await createWaveField(target.device, { size, cellSize: 0.25 });
app.session!.own(() => field.dispose(), 'wave-field');
const spectrum = new Float32Array(size * size * 2);
// 一对共轭频率，生成沿 X 轴的单位余弦波。
spectrum[2] = spectrum[2 * (size - 1)] = (size * size) / 2;
await field.update(spectrum);
const heightView = field.height.createView();
const normalView = field.normal.createView();
```

- `size` 为边长 N，必须是至少 2 的二次幂。以行优先存储频率，零频位于首项，索引 `2 * (kz * N + kx)` 开始的两项分别为实部和虚部。逆变换使用正指数，两个维度各除以 N。实值波面输入应保持共轭对称。
- `update` 接受长度为 `2 * N * N` 的有限值 Float32Array，或同一设备上大小为 `8 * N * N` 字节的未映射 GPUBuffer，后者需带 `COPY_SRC`。使用 GPUBuffer 时，应用负责确保内容为有限值。先提交频谱生成，再提交波场，随后在同一队列提交绘制。
- `height` 是 `r32float`，保存实部。`normal` 是 `rgba32float`，RGB 为 Y 向上的有符号单位法线，A 保留逆变换虚部。通过周期边界中心差分计算斜率，`cellSize` 表示相邻样本在 X、Z 方向的世界距离。可用 WGSL `textureLoad` 读纹理；线性过滤需设备启用 `float32-filterable`。
- 每次更新提交三个 dispatch，复用两个复数缓冲、初始化时上传的旋转因子表和两张纹理，共 `36 * N * N + 4 * N` 字节逻辑数据。返回的 Promise 表示已提交并完成验证检查。需要 CPU 结果时另行等待队列或读回。调用 `dispose()` 释放资源，设备丢失后需随应用重新创建。
- 每行使用一个工作组和 N/2 个线程。尺寸受工作组线程数、X 维、共享内存、纹理和存储绑定大小约束。每组最多 256 线程时，单行算法上限为 N=512，其他设备限制仍需同时满足。

## 验证

运行环境需有 Playwright、匹配的 Chromium 和 WebGPU 设备。指定全新的输出目录，`--bundle` 对应 SDK 旁须包含 `webgpu/`。

```sh
node tools/recipes/wave-field/browser.cjs --out=output/wave-field-check --bundle=build/cocosair.module.js
```

[验证脚本](./browser.cjs) 记录实际适配器、设备限制、SDK 与代码指纹、8×8 输入和读回数组。CPU 独立执行直接逆 DFT，逐项验证高度、法线和虚部。另测 128×128 解析余弦波、清零、非法尺寸、设备限额、错误输入恢复和销毁。数值误差上限为 0.00005。该检查覆盖计算结果，实际水面反射、折射和设备帧率需要另行测量。
