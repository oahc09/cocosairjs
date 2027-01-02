# Unity 层级迁移与资源分包

## 导出与编译

将 [AirSceneExporter.cs](../../tools/unity/Editor/AirSceneExporter.cs) 放到 Unity 项目的 `Assets/Editor`。选中包含网格和全部骨骼的场景根节点或 Prefab，执行 **Tools → Cocos AIR → Export selected hierarchy**。网格和要保留的基础颜色贴图需要开启读写。该编辑器脚本还需要在目标 Unity 版本中编译和实测。

在仓库根目录安装依赖后运行下列命令。替换源文件和授权声明，输出目录须为新目录。

```sh
node tools/build/unity-scene.cjs aquarium.json web-aquarium "Project asset license"
```

将整个输出目录部署到同一路径。检查 `conversion.json` 中的损失记录，再核对 `scene.glb`、可选 `controller.json` 与 `manifest.json`。完整清单包含包名、依赖、许可、字节数和内容哈希。已有项目也可直接用 [game-asset-manifest.cjs](../../tools/build/game-asset-manifest.cjs) 为散文件生成清单。

## 已实现的转换范围

- 根节点保留局部 TRS。X 轴取反，四元数 Y/Z 分量取反，三角形交换后两个索引，UV 的 V 取反。法线和切线方向同步镜像。绑定矩阵按列主序存放，左右各乘一次反射矩阵。
- 每个三角形子网格生成一个 primitive。基础颜色、可读基础贴图、金属度和光滑度转换为不透明 metallic-roughness 材质。自定义 Shader、透明混合、光照烘焙和材质贴图变换需要单独迁移。
- 仅接受每顶点最多四个骨骼权重。导出器在预览场景中按原片段帧率采样局部 TRS。变形目标、动画事件、Humanoid 重定向和脚本逻辑需要单独验证。
- 简单的单层 Animator 可以输出状态表。用 [bindAnimationTable](../../tools/recipes/asset-stream/animator.ts) 在场景激活后绑定实例与状态表，通过 `set(name, value)` 提供布尔或数值参数，每个模拟步调用一次 `update()`。按声明顺序检查条件和归一化退出时间，再由原生 Animation 执行切换和淡入淡出。应用需显式初始化参数并自行复位触发器。多层、嵌套状态、Blend Tree 和复杂过渡需重新编排。
- 导出范围是选中层级。组件配置、其他场景、Prefab 覆盖关系、粒子、相机、灯光和 UI 的重建由应用负责。检查导出警告和目标场景画面。

## 加载与回收

```ts
import { createAirGameManifest, createAirAssetPacks, GLTFLoader } from 'cocosair.js';

const baseURL = new URL('/web-aquarium/', document.baseURI);
const response = await fetch(new URL('manifest.json', baseURL));
if (!response.ok) throw Error(String(response.status));
const store = createAirAssetPacks({
    manifest: createAirGameManifest(await response.json()),
    baseURL: baseURL.href,
    maxBytes: 64 * 1024 * 1024,
    concurrency: 4,
    cache: await caches.open('aquarium-v1'),
});
const lease = await store.loadPack('scene');
try {
    const asset = await new GLTFLoader().parseAsync(lease.bytes('scene').buffer, new URL('scene.glb', baseURL).href);
    const instance = asset.instantiate();
    scene.addChild(instance.root);
    app.session?.own(() => {
        instance.dispose();
        asset.destroy();
    }, 'aquarium');
} finally {
    lease.release();
}
```

`acquire(['id'], signal)` 按依赖闭包装载，`loadPack` 按包名选取入口。共用的条目只请求一次，最后一个等待者取消时中止底层 fetch。缓存命中重新校验 SHA-256，内容变化通过 URL 的版本参数隔离。Cache Storage 为可选项，哈希验证需要安全上下文。

`maxBytes` 是库内闲置原始字节的回收预算。正在使用的租约可暂时超出预算，解码对象、返回的副本、GPU 显存和持久缓存独立计量。使用 `store.stats` 查看状态，`store.trim()` 清空闲置数据，结束时调用 `store.dispose()`。

[按距离加载配方](../../tools/recipes/asset-stream/index.ts) 通过 `createAssetStream(store, zones, onError)` 创建。每个区域指定 `pack`、`center`、进入距离 `enter`、更远的退出距离 `leave` 以及异步 `prepare(lease, signal)`。准备阶段在场景外创建资源，返回同步的 `mount()` 和 `dispose()`。每步传入 `stream.update(x, y, z)`。已离开区域的迟到结果直接释放。关闭时先 `await stream.dispose()`，然后回收 store。
