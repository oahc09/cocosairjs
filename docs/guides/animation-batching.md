# WebGL2 动画实例批次

`createAirAnimationBatch` 适合同一拓扑、同一循环片段的鱼群或植被。它复用 `createAirInstanceBatch` 的实例流，以一张 RGBA32F 纹理存放采样数据。一个可见批次在每台参与绘制的相机上提交一次索引实例绘制。内置材质使用双面、不透明、无光照的线性颜色。

需要实时关节控制、glTF 原始材质或动画混合时，使用 `createAirSkinnedGroup`。它保留独立节点、原生 Animation、SkinnedMeshRenderer 和各自的绘制提交。批次入口接受已经采样好的数据，项目应在导出阶段准备这些数组。

## 创建顶点动画批次

以下代码在 `createAirApp` 初始化完成并且场景已运行后调用。两个三角形实例共享片段，不同的起始相位和速度通过实例流提交。

```ts
import { createAirAnimationBatch, Mat4, Vec3, Vec4 } from 'cocosair.js';

const batch = createAirAnimationBatch({
    parent: scene,
    count: 2,
    indices: [0, 1, 2],
    color: new Vec4(0.1, 0.6, 1, 1),
    clip: {
        kind: 'vat',
        frameCount: 2,
        duration: 2,
        positions: new Float32Array([
            -0.3, 0, 0, 0.3, 0, 0, 0, 0.5, 0,
            -0.3, 0, 0, 0.3, 0, 0, 0.3, 1, 0,
        ]),
    },
    lod: { stepDistance: 15, freezeDistance: 40 },
});

batch.setMatrix(1, Mat4.fromTranslation(new Mat4(), new Vec3(1, 0, 0)));
batch.setPlayback(0, { phase: 0, speed: 1 });
batch.setPlayback(1, { phase: 0.5, speed: -0.5 });
batch.commit();
app.session!.own(() => batch.dispose(), 'fish-batch');
```

在应用的更新回调里调用 `batch.setTime(elapsedSeconds)`。时间为绝对秒数，默认相位为零，默认速度为 1。实例播放位置为 `fract(phase + seconds * speed / duration)`。速度为负时反向播放，速度为零时停在指定相位。改变速度时若需连续播放，应根据当前绝对时间同步调整相位。暂停时冻结传入时钟。

`setTime` 只更新材质 uniform。修改变换或播放参数后调用 `commit()` 或 `commit(start, count)`，返回实例流上传字节数。每个实例占用 64 字节，实例颜色槽保存播放参数。批次拥有纹理、网格、材质和实例缓冲，释放可重复调用。原始输入数组仍归调用者所有。

## 采样格式与包围盒

- 两种模式都使用从零开始的三角形索引。每帧等间距采样，循环末尾直接插值回首帧，导出时省略重复终帧。
- `kind: 'vat'` 的 `positions` 是按帧排列的网格局部绝对 XYZ，长度为 `frameCount * vertexCount * 3`。顶点着色器通过 `gl_VertexID` 寻址，每个顶点每帧占一个 texel。
- `kind: 'skin'` 的 `positions` 是绑定姿态 XYZ。每顶点提供四个 `joints` 索引（Uint8Array 或 Uint16Array）和四个 `weights`（Float32Array，非负且和为 1）。未使用槽位填有效索引和零权重。`jointMatrices` 是按帧、关节顺序排列的 Float32Array，每个关节一份列主序 4×4 仿射矩阵。若逆绑定矩阵已包含网格绑定变换，使用 `inverse(meshWorld) * jointWorld * inverseBind`。上传时每个关节紧凑存储为三行，每帧每关节占三个 texel。着色器线性混合两帧的蒙皮位置。
- `maxAtlasBytes` 默认 256 MiB，包含尾行填充。WebGL2 设备需有可用的顶点纹理单元和 RGBA32F 采样能力。实际 atlas 和实例缓冲的有效负载分别见 `batch.info.atlasBytes` 与 `instanceBytes`，总显存还包括静态网格和驱动分配。
- `getWorldBounds()` 返回保守包围盒，覆盖所有采样帧、绑定姿态和已提交的实例矩阵。骨骼模式按各关节影响的顶点集合构建局部盒，再将每帧的关节变换结果并入总盒。

## 距离分档与验证

距离按当前相机与实例世界原点计算。省略 `lod` 时全程插值。小于 `stepDistance` 时混合两帧，中间档只采样当前帧，达到 `freezeDistance` 后直接使用静态顶点，VAT 为首帧，骨骼模式为绑定姿态。距离分档减少顶点纹理读取，保留原三角形数量。

```bash
npm test -- --runInBand --runTestsByPath test/smoke/animation-batching.test.ts
node tools/verify/animation-batching.cjs --out=output/animation-check --bundle=build/cocosair.module.js
```

浏览器脚本要求可解析的 Playwright 和 Chromium，输出目录必须是新路径。报告包含四个时间点的双路径像素中心、实例数、上传观测和释放后的纹理存活检查。该脚本是局部功能回归，性能结论需要另外在目标硬件上测量。
