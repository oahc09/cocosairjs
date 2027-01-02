# Aquarium 水下光学与 LUT 调色

[独立配方](../../tools/recipes/aquarium/index.ts) 通过 `createAirScreenEffect` 和 `createAirScreenPass` 共享一次颜色、深度捕获。业务显式传入正在使用的 SDK，配方只在构建应用时按需引入。编译 TypeScript 时将类型别名 `cocosair` 指向项目使用的 SDK 声明。

## 使用

初始化 WebGL2 应用并运行场景后，把以下代码接入源相机。源相机使用完整视口，保持 `targetTexture` 为空。为输出四边形留出一个其他相机都看不到的用户层，例如 `1 << 19`。UI 相机优先级应高于输出相机。

```ts
import * as cc from 'cocosair.js';
import { absorptionFromTransmittance, createAquariumPass, createColorLut } from './tools/recipes/aquarium';

const lut = createColorLut(16, (r, g, b) => [r * 0.94, g, b * 0.95 + g * 0.05]);
const water = createAquariumPass(cc, {
    camera,
    layer: 1 << 19,
    priority: camera.priority + 1,
    surfaceY: 0,
    maxPath: 12,
    absorption: absorptionFromTransmittance([0.3, 0.6, 0.8], 5),
    scatter: [0.02, 0.08, 0.12],
    refractionPixels: 5,
    caustics: 0.45,
    lut,
    lutStrength: 0.5,
});
app.session!.own(() => water.dispose(), 'aquarium');
```

在应用的更新回调中传入绝对时间 `water.setTime(elapsedSeconds)`。暂停时冻结时间，变更水位可调用 `water.setWater({ surfaceY: 1.2 })`。调用 `water.setLut(lut, 0.8)` 更换 LUT 或 `water.setLut(null)` 关闭调色。仅需全屏调色时令 `maxPath: 0`，可通过 `water.setEnabled(false)` 暂停整个通道。

调用 `dispose()` 或销毁相机节点会解绑事件和采样器、恢复相机并释放目标与 LUT，重复调用安全。切换场景前优先显式释放。层、优先级和其他相机的可见性由业务负责。

## 可选景深、环境遮蔽和屏幕空间反射

创建时可传入 `depth`，也可在运行时通过 `setDepth` 整组替换。三个效果默认关闭，省略的项会被关闭。传入 `water.setDepth({})` 可以恢复原有水体与调色流程。仅使用深度效果时将 `maxPath` 设为 0。

```ts
water.setDepth({
    dof: { focusDistance: 3, focusRange: 2, radiusPixels: 8 },
    ssao: { radiusPixels: 12, distance: 0.8, strength: 1.5 },
    ssr: { maxDistance: 4, thickness: 0.12, strength: 0.4, steps: 48 },
});
```

- DOF 使用近裁剪面到表面的射线距离。距离偏差从 0 增至 `focusRange` 时，16 点圆盘采样半径平滑增加至 `radiusPixels`，上限 64 像素。单次颜色采样合成在前后景交界可能出现串色。
- SSAO 从深度差较小的一侧重建法线，以 16 个邻域深度样本计算遮蔽。`radiusPixels` 控制搜索半径，`distance` 按世界单位限制遮蔽物距离。该效果作用于已着色的场景颜色。
- SSR 由视线和表面法线生成反射方向，在世界空间前进并逐步重投影。仅当射线从可见表面前方穿过且世界距离误差不超过 `thickness` 时采样命中颜色。未命中或离屏时保留原色。`steps` 为 2 至 96 的整数，默认 32。较大步长可能跳过薄物体。`strength` 是全屏权重，当前没有逐材质粗糙度遮罩、屏幕外数据或历史帧。

三者复用同一张颜色与深度捕获，先沿折射后的 UV 计算景深与遮蔽，再叠加反射、焦散、吸收和 LUT。反射命中读取原始场景，不做递归反射。

## 颜色、深度与限制

- 输入是已编码的 RGBA8 显示色，输出直接到显示缓冲。配方按 sRGB 解码，在线性空间应用吸收和散射，再编码为 sRGB 并应用 LUT。源相机由该配方独占。HDR 处理链见 [颜色管理](../manual/color-management.md)。
- 使用当前帧源相机的逆视图投影矩阵，从深度重建近裁剪面到可见表面的线段。水体占据 `y <= surfaceY` 的半空间；光程取线段在水中的长度，上限为 `maxPath`。这不是有限鱼缸边界或多层透明物体的精确求交。未写深度的透明表面使用其后的深度。
- 线性透过率为 `exp(-absorption * path)`。可以直接设置 RGB 每单位距离的非负消光系数，或用 `absorptionFromTransmittance` 从厚度和透过率求出系数。散射色采用线性 RGB。场景单位需与标定厚度一致。
- 波纹在世界坐标中变化，折射位移以源目标像素计量，在前景深度突变处回退到未偏移采样。焦散为程序化近似。镜像相机、裁剪与多通道反射可参考 [water-multipass](../../examples/water-multipass/src/main.ts)。
- LUT 边长为 2 至 64，转换函数输入和输出均为 [0,1] 的显示 sRGB。外部 LUT 使用横向排列的蓝色切片，行是绿色，列是 `blue * size + red`。RGBA8 每像素四字节，纹理尺寸为 `size² × size`，RGB 使用三线性插值。LUT 同时影响水上和水下画面。

## 验证

```bash
npm test -- --runInBand --runTestsByPath test/smoke/aquarium.test.ts
node tools/verify/aquarium.cjs --bundle=build/cocosair.module.js --out=output/aquarium-check
```

浏览器脚本使用 Playwright Chromium，要求 SDK 具备与源码匹配的构建回执，输出目录必须为新路径。检查覆盖水上对照区、两种已知光程的吸收、折射、动态焦散、LUT 换色和撤销、开关恢复、调整尺寸及纹理对象释放。

深度回归单独比较焦内与焦外条纹、遮蔽邻域及镜面区域。SSR 负控采用正交投影，保持红色标记的屏幕投影不变，只把标记后移到反射射线的搜索范围之外，验证镜面上的命中随深度消失。三个效果分别关闭后均须恢复基准像素。
