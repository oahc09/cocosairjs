# WebGPU 粒子状态流

`createAirGpuParticleField()` 是显式启用的实验性 Cocos AIR 功能。它使用已初始化的 AIR WebGPU 设备，不创建其他设备，也不会回落到 WebGL2。它面向 Shards 类的平面发射场：GPU 保留位置与速度，输入结束后仍有惯性，并在同一帧计算、绘制邻近线。

```ts
import { createAirApp, createAirGpuParticleField, director, Director, Scene } from 'cocosair.js';

const app = await createAirApp({ canvas, renderer: 'webgpu' });
const ctx = canvas.getContext('webgpu')!;
const field = await createAirGpuParticleField({ count: 8192, seed: 11, format: navigator.gpu.getPreferredCanvasFormat() as 'bgra8unorm' | 'rgba8unorm' });
app.run(new Scene('particles'));
// Demo uses a fixed tick. Production callers budget catch-up steps against elapsed time.
const frame = () => field.stepAndDraw({ dt: 1 / 60 }, { texture: ctx.getCurrentTexture() });
director.on(Director.EVENT_AFTER_DRAW, frame);
app.session?.own(() => { director.off(Director.EVENT_AFTER_DRAW, frame); field.dispose(); });
```

- `step({ dt, pointer, spring, drag, linkRadius })` 只更新模拟；`draw(target)` 只绘制现有状态；`stepAndDraw()` 保证积分、空间网格、连线、绘制在同一次 WebGPU 命令提交中。上层控制时钟、指针与质量档位。目标由调用方持有，必须来自同一设备，格式匹配且为单采样二维颜色附件。`load: true` 可叠加内容，默认清空目标。当前是显式合成，不接管材质队列或深度。
- 上限 65,536 实例，不承诺任何设备帧率。每步 GPU 缓冲中积分位置和速度，再构建 64×64 空间格，检索周边 9 格、每格最多 32 报名，输出每个粒子至多一条邻近线。高密度桶超出容量会漏线；溢出时的入格顺序不承诺跨设备一致。无二次复杂度全局搜索、无稳态 CPU 粒子上传或读回（组合帧只上传 48 字节 uniform）。`linkRadius: 0` 禁用邻接；`links: false` 仅禁用显示。
- 指针使用对齐短边的模拟坐标 `[-1,1]`，不接收 CSS 像素。支持固定种子和显式初始状态。粒子受回弹力和阻尼影响，输入移除不重置速度。本功能不包含三维网格碰撞、几何碎片翻转、软粒子景深或原作完整着色组合。
- `dispose()` 幂等释放所有自有 GPU 缓冲；传入 AbortSignal 可取消初始化或释放已创建的 field。设备失效后不继续提交，已登记缓冲会释放；没有承诺透明恢复。不要把这个 field 的状态混入内置 `ParticleSystem` 或 WebGL2 实例批次。

## 专项验证

```sh
npm run build
NODE_PATH=/path/to/playwright/node_modules AIR_EVIDENCE_BROWSER_EXECUTABLE=/path/to/chrome \
  node tools/verify/gpu-particle-field.cjs
```

验证使用真实浏览器 WebGPU 缓冲与纹理读回，比较独立的运动数值、放手后惯性、已知邻居、实际连线像素、64K 绘制、resize 与释放；应用演示还验证指针、暂停及会话释放。不新增默认 CI 项。Linux 无头软件环境可设置 `AIR_GPU_PARTICLE_SOFTWARE=1`，仅将测试用 canvas 表面替换为可读回的真实 GPU 纹理，仍运行完整 AIR 启动与同一设备上的原生 WGSL。该模式不认证真实画布呈现、物理 GPU 或手机性能。
