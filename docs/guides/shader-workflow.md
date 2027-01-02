# WebGL2 着色器热更新与帧诊断

在开发页使用 [Shader 工作流](../../tools/debug/shader-workflow.ts) 和 [诊断会话](../../tools/debug/diagnostics.ts)。让打包器将 `cocosair` 设为 external，页面通过同一份 import map 加载主 SDK。开发工具沿用应用的场景、director 和设备。

## 预览片元着色器

在仓库根目录创建开发入口时可如下导入。先启动应用、运行场景，并为相机可见的 `MeshRenderer` 设置带 UV 的四边形和原始共享材质。屏幕效果使用裁剪空间位置，适合在独立预览四边形上调色。

```ts
import { createAirShaderWorkflow } from './tools/debug/shader-workflow';

const preview = createAirShaderWorkflow({
    renderer,
    slot: 0,
    decode: (body) => ({
        name: 'water-preview',
        body,
        constants: ['tint'],
        defaults: { tint: [0.1, 0.6, 0.8, 1] },
    }),
});

const stop = preview.watch('/shaders/water.frag', (error) => console.error(error));
```

让开发服务器以文本提供 `water.frag`。引擎生成版本声明、常量块、采样器和输出变量，文件只写片元主体。

```glsl
void main() {
    cc_FragColor = vec4(tint.rgb * (0.5 + 0.5 * v_uv.y), tint.a);
}
```

`watch` 立即请求，之后每次请求结束再等待 750 ms。内容改变才重新编译。第三个参数可指定轮询间隔。调用 `stop()` 停止轮询，调用 `preview.close()` 释放工具创建的材质与 Effect，并恢复原共享材质。页面退出和场景释放前应关闭工作流。开发服务器需要能独立更新片元文件，整页自动刷新会重建场景。

## 预览编译后的 Effect JSON

对有自己顶点变换、材质属性和渲染状态的网格，省略 `decode` 即可读取 JSON。每次创建候选材质时通过 `configure` 重绑应用持有的纹理和 uniform。以下属性名需要与实际 Effect 一致。

```ts
const workflow = createAirShaderWorkflow({
    renderer,
    configure(material) {
        material.setProperty('mainTexture', texture);
    },
});
try {
    const { passes } = await workflow.load('/effects/fish.json');
    console.table(passes[0].uniforms);
} catch (error) {
    console.error(error);
}
```

也可用 `workflow.reload(json)` 同步更新。手动更新将停止原轮询并取消在途下载。JSON 预检沿用 [effect-layout](../../tools/debug/effect-layout.ts)，范围为无条件 vec4、mat4 块与 sampler2D，需要 glsl3 和 glsl4 双份源码。工作流按默认 technique 和实际子模型宏触发 WebGL2 编译、链接，返回驱动报告的活跃 uniform。编译失败可检查错误的 `stage`、`driverLog`、`numberedSource`。检查通过只证明程序可链接，仍需在代表性镜头下核对像素。

每个工作流独占一个共享材质槽。已有实例材质时会拒绝操作，避免覆盖实例状态。调试期间请勿在该槽创建实例、切换模型或让其他渲染器引用预览材质。切换失败保留已绑定版本。引擎的全局程序缓存可能保留已编译的变体，长时间编辑后重新载入页面可重建缓存。

## 定位材质与帧预算问题

```ts
import { createAirDiagnosticsSession } from './tools/debug/diagnostics';

const diag = createAirDiagnosticsSession({ app });
try {
    const profile = await diag.profile({ frames: 120, gpu: true, timeoutMs: 30000 });
    console.log(profile.gpuStatus, profile.gpuReasons);
    console.table(diag.analyzeBudget({ targetFPS: 60, maxDraws: 250 }).checks);
    const queues = await diag.captureQueues();
    const materials = diag.inspectMaterials();
    console.log(queues, materials, diag.exportJSON());
} finally {
    diag.close();
}
```

- `inspectMaterials()` 读取实际渲染材质，包含节点、槽位、实例状态、混合、深度、剔除与纹理绑定。检查不会创建材质实例。
- `captureQueues()` 观察下一帧各相机的原生 legacy 队列。用 `nodeId` 对应队列的 `node.uuid`，并比对 `program`。查看 `excluded` 了解未覆盖的提交路径。自定义管线返回不可用状态，空相机列表表示本帧未收到队列快照。
- `analyzeBudget()` 分别比较帧间隔、CPU 帧耗时和 GPU draw 区间的 p95。GPU 缺样时判定为 `unavailable`。绘制次数、`maxTextureBytes` 和 `maxBufferBytes` 使用本次设备计数峰值。数据不能证明呈现帧率或物理显存占用。
- `exportJSON()` 包含当前场景、资产、材质、错误和同一场景上一次成功的 profile。可按需单独保存队列结果和 `await diag.captureFrame()` 返回的 PNG。

## 本地验证

安装可解析的 Playwright 和匹配的 Chromium 后运行 [浏览器探针](../../tools/debug/shader-workflow-browser.cjs)。给 `--out` 指定全新目录，可用 `--bundle` 选择其他候选。

```sh
node tools/debug/shader-workflow-browser.cjs --out=output/shader-workflow-check
```

探针保留 SDK 和工具指纹、原始编译错误、相机队列、预算检查及六张 PNG，依次校验原材质、JSON 更新、片元热更新、编译失败保留上一帧颜色、修正恢复和关闭还原。

## 对比应用截图

[PNG 回归工具](../../tools/debug/visual-regression.cjs) 可以独立使用。采图时固定相机、DPR、视口、随机种子和动画采样时间。用相同的捕获方式生成两张 PNG，避免把页面合成结果与 canvas 读回混合比较。

以下命令对比热更新成功和失败回滚后的中央区域。

```sh
node tools/debug/visual-regression.cjs --baseline=output/shader-workflow-check/updated.png --actual=output/shader-workflow-check/rollback.png --roi=128,96,64,48 --out=output/shader-workflow-rollback
```

- `--roi=x,y,width,height` 从 PNG 左上角开始，以物理像素为单位。省略时比较全图。图片尺寸必须相同，越界区域会报错。
- `--tolerance` 是每个 RGBA 通道允许的最大字节差，范围 0 到 255。任一通道超出即计为变化像素。`--max-changed-ratio` 是区域内允许的最大变化比例，范围 0 到 1。两项默认均为 0。
- 输出目录必须是新目录。工具保留输入副本、SHA-256、`report.json` 和区域差异图 `diff.png`，红色标记变化像素。退出码 0 表示通过，1 表示超出阈值，2 表示输入或执行错误。
- 测试脚本可以通过 `require('./tools/debug/visual-regression.cjs').comparePng(baselineBytes, actualBytes, { roi, tolerance, maxChangedRatio })` 比较两个 PNG Buffer。返回对象包含 `passed`、`changedPixels`、`changedRatio`、`firstDifference`、`maxDelta` 和 `diff` PNG Buffer。
