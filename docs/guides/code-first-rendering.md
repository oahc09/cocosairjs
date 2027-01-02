# 场景分辨率、离屏渲染与动画诊断

在仓库根目录运行 `npm run build` 更新本地主入口。TypeScript 消费方还需运行 `npm run build:dts`。以下代码假定已用 `createAirApp` 创建 app，并已调用 `app.run(scene)`。渲染目标与 HDR 后处理使用默认 WebGL2 路径。

## 保留 UI 清晰度

```ts
import { createAirPostProcess, createAirResolutionManager } from 'cocosair.js';

const post = createAirPostProcess(camera, { toneMapping: 'aces', bloom: { enabled: true } });
app.session?.own(() => post.dispose(), 'HDR');
const resolution = createAirResolutionManager(app, {
    cameras: [camera],
    postProcesses: [post],
    aspectRatio: 21 / 9,
    sceneScale: 0.75,
    maxRenderWidth: 2560,
});

resolution.configure({ aspectRatio: 21 / 9, sceneScale: 1 });
```

- `pixelRatioCap` 与 `setAirRenderScale` 控制整个画布。管理器读取实际 backing 像素，`sceneScale` 和 `maxRenderWidth` 只控制列出的后处理捕获与离屏目标。设置全分辨率时仍受画布实际尺寸限制。
- `configure` 替换整套预设，省略宽高比时铺满画布。画布变化后在绘制前同步。检查 `resolution.info` 的目标尺寸和 `post.info` 的实际尺寸，后者在下一次捕获时更新。
- 列入 `cameras` 的相机共享居中的 contain 视口。全屏 UI 相机独立渲染，留边底色由先绘制的全屏相机清除。现有镜头光晕要求全视口。
- `targets` 接收独立的 AirRenderTarget 数组，各目标会继续应用自身的 scale。避免重复传入 `post.source`。管理器由场景会话清理，手动 `dispose()` 可提前恢复相机视口和后处理比例。调用方负责目标的释放。
- 只管理单个后处理时可直接使用 `post.setResolutionScale(0.5)`。需要自动调节时，在创建管理器时传入 `adaptive: { targetFPS: 60, samples: 30, minScale: 0.5, step: 0.1 }`。每 30 个有效 GPU 样本比较一次中位数，超过预算 8% 时降一档，连续两个窗口低于预算 75% 时升一档。上限受场景预设和最大宽度约束。通过 `resolution.adaptive` 查询样本数、调节次数与不可用原因。与 Profiler 同时开启时，WebGL2 对重叠查询的限制可能导致缺样。

## 物理材质与标签

`createAirPhysicalMaterial({ color: [0.2, 0.6, 0.9], metallic: 0.15, roughness: 0.3, clearcoat: 0.6, iridescence: 0.4 })` 复用 glTF 的材质实现。颜色系数使用线性值。baseMap 使用 sRGB 编码的颜色像素和线性 GPU 格式，由着色器解码。法线与金属粗糙度贴图按线性数据读取。启用 transmission 需运行支持背景捕获的前向管线。材质由调用方销毁。

`createAirDOMOverlay({ canvas: app.canvas })` 返回覆盖层。用 `overlay.attach(element, node, camera, { fixedPixels: true })` 将标签中心对准节点，尺寸使用 CSS 像素。每帧相机更新后调用 `overlay.update()`。用 `setInputMode('modal')` 遮挡新的画布指针命中，`'passthrough'` 允许穿透，`'interactive'` 恢复控件命中。已捕获的指针与键盘快捷键由应用在切换模式时处理。退出时调用 `overlay.dispose()`。

## 共享资产，独立骨骼状态

```ts
import { createAirSkinnedGroup, GLTFLoader } from 'cocosair.js';

const asset = await new GLTFLoader().loadAsync('/models/fish.glb');
const school = createAirSkinnedGroup({
    asset,
    parent: scene,
    count: 12,
    clip: 'Swim',
    phaseStep: 1 / 12,
});
school.instances.forEach(({ root }, i) => root.setPosition(i - 6, 0, 0));
school.animations[0].getState('Swim').speed = 1.2;
school.play('Idle', 0.25);
app.session?.own(() => school.dispose(), 'school');
```

片名取自模型。父节点须在运行中的场景里激活。组复用 glTF 的原生 Animation 和实时 SkinnedMeshRenderer，每个实例独立维护播放速度、相位和姿态。各渲染器分别提交绘制，实例数量仍会影响动画求值与绘制次数。使用 `pause()`、`resume()` 控制整组。资产由调用方按加载来源管理，在所有使用者释放后回收。

## 离屏通道

```ts
import { createAirRenderGraph } from 'cocosair.js';

const graph = createAirRenderGraph();
graph.addPass({ name: 'mask', execute: ({ output }) => drawMask(output.renderTexture) });
graph.addPass({
    name: 'blur',
    reads: ['mask'],
    target: { scale: 0.5, filter: 'linear' },
    execute: ({ read, output }) => drawBlur(read('mask').texture, output.renderTexture),
});
graph.compile(['blur']);
app.session?.own(() => graph.dispose(), 'offscreen graph');
```

`drawMask` 和 `drawBlur` 是应用提供的同步绘制函数。每帧调用 `graph.execute(width, height)`，随后消费 `graph.output('blur').texture`。通道必须在回调返回前提交绘制并覆盖目标，禁止延后到相机下一帧。使用 `graph.plan` 查看顺序和被剔除通道，`graph.stats` 查看池复用。中间纹理在最后一次读取后回收，输出借用到下一次执行、修改、编译或销毁为止。多张图可传入同一个 `createAirRenderTargetPool()`，由调用方最终释放共享池。

## 开发诊断

将 [诊断入口](../../tools/debug/diagnostics.ts) 作为独立开发模块打包，保留 `cocosair` 为 external，使用 importmap 指向应用同一份 SDK。浏览器端可直接使用以下调用。

```ts
const diagnostics = createAirDiagnosticsSession({ app });
try {
    const profile = await diagnostics.profile({ frames: 300, gpu: true });
    console.log(profile.cpuMs, profile.intervalMs, profile.gpuMs, profile.gpuStatus);
    const frame = await diagnostics.captureFrame();
    console.log(frame.width, frame.height, diagnostics.exportJSON());
} finally {
    diagnostics.close();
}
```

CPU 帧时间、连续帧间隔、异步 GPU 查询和截图分开记录。缺失的 GPU 样本保留为 null，资源字节数来自设备计数器。采样结果不代表屏幕实际呈现时刻。需要实时面板时调用 `show()` 和 `hide()`。

## 本地回归

在 Playwright 和 Chromium 可用时运行 `node tools/verify/code-first-rendering.cjs --out=output/rendering-check-01`。每次使用新目录，可用 `--bundle` 指定带源码绑定文件的候选 SDK。探针使用本地 Fox.glb，检查两档 DPR、动画相位与暂停、动态网格调用次数、离屏通道像素、资源复用和场景释放。
