# 液滴光学：投影透射、粗糙折射与运行时环境图

WebGL2 默认 Forward 渲染路径。现有 glTF 资产与 `AirTransmissionCapture` 的默认采样不变；以下能力均显式启用。

## glTF 传统 UV 与投影折射

```ts
const capture = captureNode.addComponent(AirTransmissionCapture);
capture.configureOptics({ projected: true, roughnessMipmaps: true });
capture.mainCamera = camera;
// 随后用 GLTFLoader 解析并实例化 transmission/volume/dispersion 材质。
```

- `projected`：按视线、法线、每通道 IOR、厚度及对象轴缩放近似折射路径，再把端点投影到当前帧背景。零厚度的吸收为 1；背后或屏外坐标仍受可见场景色约束。只计算路径端点，不追踪第二次界面、屏外场景、相互重叠的复杂玻璃体。
- `roughnessMipmaps`：每次背景相机绘制完，生成真实的 `RGBA8` mip 链。粗糙度或 IOR 回到零折射时选择 LOD 0；该选项可独立使用。这里保留既有 glTF LDR 场景色编码，不能当成线性 HDR 过滤。
- 需在赋值 `mainCamera` 前配置。这里的 projected/roughnessMipmaps 光学教程使用每场景一个 capture、全视口透视相机；变更主相机时先解除旧绑定。新代码可用 `sampledSceneColor` 取得当前采样视图；`sceneColor` 仍为底层渲染目标。两者都是借用引用，不应由调用方销毁。
- [Glass Refraction](../../examples/glass-refraction/) 示例 URL 支持 `?optics=projected`、`?optics=rough`、`?optics=both`。没有参数时走旧路径。

对于 Custom WebGPU，可通过 experimentalWebGPUSingleView: true 显式开启基础单视图透射/volume/
dispersion（需要实际 RGBA8 capture+sample 支持）。不能与上述投影/粗糙 mip 选项混用；重叠相机
或同场景第二捕获在单视图模式明确拒绝。可另选 `experimentalWebGPUMultiView: true` 运行已注册同场景基础多视图（各视图独立材质 descriptor/UBO）；同样不支持投影/mip/instancing 及未注册重叠相机。实际软件 GPU 原生证据及默认未开启行为见 [glTF 运行时](../gltf/gltf-runtime.md)。

## 自定义液滴 Effect：同帧颜色 mip 链

```ts
const target = createAirRenderTarget({
    width, height, colorFormat: 'rgba16f', filter: 'linear', colorMipmaps: true,
});
target.attachCamera(backgroundCamera); // priority 低于消费相机，visibility 排除所有液滴。
target.bindColor(liquidMaterial, 'sceneColor'); // 自动随 resize 绑定新纹理。
```

1. 颜色 mip 在相机结束时生成；若启用 MSAA，先 resolve。手动驱动捕获时在采样前调用 `resolve()`。用 `target.info.colorMipLevels - 1` 作最大 LOD，支持非 2 的幂尺寸。
2. 必须显式使用 `linear` 过滤和 `rgba8` 或 `rgba16f`，浮点附件及线性采样能力不足时拒绝，不偷偷降级。需要线性 HDR 时，背景写入也必须保持线性。
3. mip 纹理持有额外的 LOD 0 和后续 mip；这是一次 GPU blit 和一次链生成，不适合默认开在所有相机上。自定义 Effect 负责色彩空间、屏幕外策略和显示输出；释放时调用 `target.dispose()`。

## 动态环境图

```ts
const data = await prefilterAirEnvironment(
    { width, height, radiance }, // Float32Array: 逐行、无 alpha、线性 RGB；第一行为北极。
    { source: 'approved-panorama@revision', faceSize: 32, samples: 64, signal },
);
const environment = createAirPrefilteredEnvironment(data);
// 如果要绑定到内建 PBR：先为场景配置兼容的 envmap 和 IBL，
// 然后 bindAirPrefilteredEnvironment(scene, environment.texture, environment.contract)。
```

CPU 使用可复现 GGX 采样，分批让出事件循环并支持取消。输出是符合 AIR 原生 LOD 合同的六面实际卷积 mip、Cocos RGBE 编码（指数底数 1.1），不同于 Radiance 文件 RGBE。输入可从调用方的 HDR 解码器或已线性化的 JPG/PNG 获得；接口不加载 URL，不自动缓存，不生成漫反射卷积，也不提供 GPU PMREM。只在换素材时运行；复用由调用方持有的结果，解绑后 `environment.dispose()`。RGBE 存储的三线性插值并非全精度线性浮点插值。WebGPU、手机硬件帧时和与其他引擎的像素一致性未认证。

## 定向验证

```sh
npm run build
NODE_PATH=/path/to/playwright/node_modules AIR_EVIDENCE_BROWSER_EXECUTABLE=/path/to/browser \
  node tools/verify/liquid-optics-browser.cjs
```

WPE WebKit 使用 `AIR_LIQUID_BROWSER=webkit` 加匹配的可执行文件。验证实际 native 渲染、不同光学模式像素、mip 读回、环境立方图上传，以及 resize 后重新分配。浏览器的 GPU 结果与正式产品画面、真机性能验收分开。
