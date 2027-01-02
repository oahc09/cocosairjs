# GPU 批量粒子

该配方接收应用已加载的 Cocos AIR SDK。使用 WebGL2 时，原生 `createAirInstanceBatch` 提供静态索引四边形和实例流。顶点着色器根据 `gl_InstanceID`、种子、时间与指针计算粒子位置，片元着色器绘制带柔边的加色光点。

## WebGL2 轨道场

在页面的 import map 中将 `cocosair` 指向主 SDK。下面的代码从仓库根目录导入配方，在已运行的场景中创建局部 XY 平面上的粒子。相机需要能看到父节点的图层以及局部坐标 `[-1,1]`，例如位于 `(0,0,3)`、正交半高为 1 的相机。

```ts
import * as cc from 'cocosair';
import { createParticleField } from './tools/recipes/gpu-field/index.js';

const field = await createParticleField(cc, { backend: 'webgl2', parent: scene, count: 10000, seed: 101 });
const tick = () => {
    field.step({ dt: 1 / 60, pointer: { x: 0.42, y: 0.15, strength: 18, radius: 0.75 } });
};
cc.director.on(cc.Director.EVENT_AFTER_UPDATE, tick);
app.session!.own(() => {
    cc.director.off(cc.Director.EVENT_AFTER_UPDATE, tick);
    field.dispose();
}, 'orbital-field');
```

示例每个更新事件推进固定一步。需要与墙钟同步时，由应用的固定步长循环调用 `step`。暂停时停止调用，`dt: 0` 只更新扰动。指针坐标为局部平面坐标，中心为原点，Y 轴向上。省略 `pointer` 即撤销扰动。粒子半宽 `size` 默认 0.012 个局部单位。

数量为 1 到 65,536。每个实例的静态流占 64 字节，`field.info` 统计实例流和 CPU 暂存区。初始化时有与粒子数成比例的分配和上传，每步只更新两个 vec4。不同粒子场共享已注册的着色器模板。调用 `dispose()` 释放各自的节点、实例批次、网格和材质，可重复调用。

## WebGPU 原生计算

显式选择 WebGPU 启动后，传入 `{ backend: 'webgpu', count: 10000 }` 会委托 SDK 的 `createAirGpuParticleField`，直接返回原生句柄。调用者提供同设备且格式匹配的 GPUTexture，并用 `stepAndDraw(input, { texture })` 提交。支持持久速度积分、弹簧、阻力和网格邻接连线，步长需大于零。WebGL2 版本是无历史的解析轨道，采用场景相机提交，不具备这些计算语义。两条入口均要求已初始化匹配的后端。

## 验证

运行环境需有 Playwright 和匹配的 Chromium。指定全新的输出目录，可选 `--bundle` 指向候选 SDK。

```sh
node tools/recipes/gpu-field/browser.cjs --out=output/orbital-field-check
```

探针只验证 WebGL2。它保存 6 张 PNG，核对真实索引实例数和静态缓冲上传、暂停、时间推进、同一时刻的指针响应与恢复、重复释放后缓冲失效与绘制消失。报告中的内存数据来自设备计数器。WebGPU 计算路径需另行实机验证。
