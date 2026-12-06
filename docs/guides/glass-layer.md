# 液体玻璃渲染层

`createAirGlassLayer` 从主入口 `cocosair` 导入。它在输出相机完成绘制后叠加屏幕空间玻璃。一个层可创建多个表面，所有表面采样调用方提供的同一张 `AirRenderTarget`。

## 接入

先通过 `createAirApp` 启动默认 WebGL2 Forward 管线。将背景相机的输出绑定到线性、预乘 alpha 的颜色目标，并安排它先于展示相机运行。展示相机负责显示背景或业务内容，玻璃层随后读取同一份背景。

```ts
import { createAirGlassLayer, createAirRenderTarget } from 'cocosair';

const capture = createAirRenderTarget({
    width: canvas.width,
    height: canvas.height,
    colorFormat: 'rgba8',
    depthFormat: 'none',
    filter: 'linear',
});
const detach = capture.attachCamera(backgroundCamera);

const glass = createAirGlassLayer({
    camera: outputCamera,
    source: capture,
    width: canvas.clientWidth,
    height: canvas.clientHeight,
});
const panel = glass.addSurface({
    x: 28, y: 48, width: 280, height: 132,
    radius: 24, blur: 11, refraction: 12,
    tint: [0.014, 0.056, 0.063], tintStrength: 0.51,
});
const lens = glass.addSurface({
    x: 46, y: 98, width: 96, height: 46,
    radius: 18, blur: 0, refraction: 16, dispersion: 1.4,
    order: 1,
});

lens.setOptions({ x: 150 });

// 根据布局变化同步 CSS 坐标。背景背板变化时再重建捕获尺寸。
glass.resize(canvas.clientWidth, canvas.clientHeight);
capture.resize(canvas.width, canvas.height);

app.session?.own(() => {
    glass.dispose();
    detach();
    capture.dispose();
});
```

坐标以输出视口左上为原点，位置、圆角、模糊和折射均使用 CSS 像素。层根据实际输出尺寸做 DPR 换算。表面可部分超出视口，提交时按屏幕范围裁剪。

## 顺序与所有权

`order` 越大越晚合成，同值按创建顺序合成。重叠表面都折射原始背景；后绘制表面的半透明边缘与前面的结果混合。不同输出相机可创建各自的层并共享目标，跨相机顺序由 `Camera.priority` 决定。对后置相机使用保留前层颜色的清除配置。

`setOptions` 接受局部参数，非法更新在应用前抛出 `AIR_E_GLASS_LAYER`。透明度、强度和线性 RGB 值使用 0–1，`visible: false` 让表面跳过绘制。半径会限制到表面短边的一半。几何与光学附带的输入范围可见 [接口源码](../../src/air/rendering/glass-layer.ts)。

表面和层的 `dispose()` 可重复调用。相机节点销毁时也会释放绑定的层。一个表面释放后，其余表面照常绘制；层释放后，调用方仍持有背景目标。关闭时可先解除玻璃，再解除捕获相机并释放目标。

P1 支持单颜色输出、完整视口及 WebGL2 默认 Forward 管线。背景颜色可为线性 RGBA8、RGBA16F 或 RGBA32F。输出是显示用途的合成，应放在最终展示相机；背景捕获与输出须为不同目标。网页元素布局、输入和焦点管理由调用方处理。

## 液滴与跨控件透镜

给表面设置 `droplet: { x, y, radius, softness }`，圆形液滴就会与圆角主体做 SDF 平滑并集。`x` 和 `y` 以表面左上角为原点，四个参数都使用 CSS 像素。`softness: 0` 使用硬并集，`droplet: null` 恢复主体。液滴可以伸出原矩形，渲染层会扩展裁剪范围，仍采样原有背景。

```ts
panel.setOptions({ droplet: { x: 296, y: 66, radius: 18, softness: 24 } });
```

`createAirGlassDOMAdapter` 是可选的 DOM 几何适配器。它将元素的边界同步到玻璃层，相同的透镜可以在独立 DOM 控件之间移动。原生按钮、标签、焦点和键盘事件保持由应用控制。

```ts
import { createAirGlassDOMAdapter } from 'cocosair';

const dom = createAirGlassDOMAdapter(canvas, glass);
dom.bind(panelElement, { style: { blur: 10, radius: 24 } });
const selection = dom.bind(firstButton, { travel: true, style: { blur: 0, order: 1 } });

selection.setTarget(secondButton);
dom.update(deltaTime);

// 用 CSS 显示应用自己的磨砂样式。
dom.setLayer(null);
// 退出时停止 ResizeObserver 和监听，释放由适配器创建的表面。
dom.dispose();
```

每帧在绘制前调用 `update`。布局变化由 ResizeObserver、滚动和视窗事件触发重新测量，应用主动移动元素后也可以调用 `invalidate()`。系统启用 `prefers-reduced-motion` 时，透镜直接对齐目标。没有原生层或 WebGL 上下文丢失时，元素获得 `data-air-glass-fallback` 或 `data-air-glass-lens` 标记，样式由应用提供。恢复原生显示时由调用方提供已就绪的层。适配器只借用层与背景，释放它自己的表面和监听，DOM 元素仍由应用管理。

完整交互和回归命令见 [Pelagic Observatory](../../examples/liquid-glass-hud/README.md)。
