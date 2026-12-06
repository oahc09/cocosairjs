# Pelagic Observatory

一个程序化海洋观测 HUD。可见光、热成像和洋流模式改变实际场景 shader，选择透镜可在轨道和轨道控制按钮之间移动。按住轨道控制按钮会压缩玻璃、改变折射并在侧边拉出融合液滴，点击暂停或恢复星球运动。单选组支持方向键，按钮支持 Enter 和空格。

```powershell
npm run build
npm run dev -- --example liquid-glass-hud
```

打开 [Liquid Glass HUD](http://127.0.0.1:7454/liquid-glass-hud/)。

## 渲染与资源

- 捕获相机只绘制程序化星球所在的图层。每帧在一个线性 RGBA8 `AirRenderTarget` 中提交一次背景绘制。
- 展示相机把捕获颜色铺到屏幕上。[createAirGlassLayer](../../docs/guides/glass-layer.md) 在相机结束后叠加磨砂面板、选择轨道、滑动透镜与按压按钮。四个表面共同读取这张纹理。文字和交互控件由原生 HTML 绘制。
- 玻璃复用 [E09 Glass](../shader-glass/README.md) 的折射、Vogel 模糊、RGB 色散和方向边缘光。适配层将轮廓和折射半径换算到 CSS 像素，用帧缓冲 UV 定位背景。最终着色器执行单次颜色编码。星球、轨道和界面均为本示例程序化生成，许可沿用仓库与 E09 [原始许可说明](../shader-glass/UPSTREAM.md)。
- 可选 DOM 适配器同步元素布局与玻璃形状，背板尺寸变化触发目标重建及纹理重绑。场景会话负责取消监听、解绑相机和材质、释放附件及自有网格。系统开启减少动态效果时，星球默认暂停，透镜直接就位，按压保留即时反馈并省去液滴动画。WebGL2 不可用时，DOM 控件仍可以操作，页面显示 CSS 磨砂样式。

## 定向验证

先准备可解析的 Playwright、项目依赖及默认 ESM SDK。在 Windows 上可用本机 Chrome 采集。

```powershell
node tools/verify/liquid-glass-hud.cjs --out=output/new-liquid-glass-attempt "--chrome=C:/Program Files/Google/Chrome/Application/chrome.exe"
```

`--out` 指向新目录。可选 `--bundle` 指向候选 JS。验证运行桌面 DPR 1、桌面 DPR 2 和竖屏 DPR 2。逐项保留开启及关闭玻璃、按压、热成像和洋流的截图，检查选中透镜的中间位置和键盘切换。重叠样本验证换序、同序、非法更新、单表面释放和跨相机共享。单独释放第二层后验证其 GL 缓冲失效且背景纹理仍可用。缩放后检查旧 GL 纹理和帧缓冲失效，关闭时检查最终附件、顶点和索引缓冲及自有材质。

性能窗口分别采集 4 表面 180 帧和 32 表面 120 帧。原生 WebGL 绘制计数与相机回执各自核对一帧一次捕获。报告帧间隔、CPU 绘制段及可用的 GPU 时间查询，采图与像素比较放在计时窗外。本例是默认 WebGL2 路径的定向验证，Gallery 维持 draft。

P2 的额外回归覆盖按压时透镜在独立控件间的中间位置、液滴软并集与硬并集的间隙像素、DPR 1/2 下的减少动态效果和 WebGL2 缺失降级，以及 DOM 标记和 GPU 资源的释放。
