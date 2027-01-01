# EX10 Shared Transmission Studio — 2027-01-01

浏览器直接打开 `examples/shared-transmission-studio/index.html`（从仓库根目录的 HTTP 静态服务访问已构建的 SDK 和 vendor 资源）。在同一实际页面切换 10/100 个真实 glTF 实例、两个场景色捕获、折射体积厚度、视图 B 尺寸、A 相机重新绑定、重复相机拒绝、重置和资源退休。四个预览画布只是翻转原生 RenderTexture 的 RGBA readPixels，不实现玻璃渲染。图案/混合槽均为原创建模数据；所有玻璃共享导入的材质模板，实际材质实例相互独立，模板保持不变。

复验使用源绑定 compiler-map 1092 条，SDK SHA256 `b047226ea5b50121e503faa50487846350ebfdb0acba35c400e51f915fbff476`，引擎基线 `13e22428260e8963b4be0d41dfaa8d7577953bbc`，Chromium 158 SwiftShader WebGL2。退出码 0；两条管线各 13 个实际 UI 状态，26 张整页截图、完整实际读回 SHA256/原生状态收据见 `evidence/`。另验证显式 WebGPU 不支持页面。

| 真正原生渲染项 | Legacy | Custom |
|---|---:|---:|
| 10 实例 + 混合 5-slot renderer，2 个主相机 / 2 个有效捕获相机 | 82 GPU draw calls | 86 GPU draw calls |
| 100 实例 + 混合 renderer，2 主 / 2 捕获 | 262 | 266 |
| 100 实例，关闭 A 捕获后 2 主 / 1 捕获 | 148 | 151 |
| 10 实例原始两视图，主图相对各自捕获的变化像素 | 8505 / 8505 | 8505 / 8505 |
| 100 实例，B resize 至 336×216，变化像素 | 11985 / 15223 | 11985 / 15223 |
| 原始捕获绿色不透明 / 黄色 alpha mask / 红色被裁弃 / 洋红色 ordinary blend 像素 | 299 / 286 / 0 / 0 | 299 / 286 / 0 / 0 |
| 同帧主图洋红色普通 Blend | 286 | 286 |

真实双视图 main/capture 哈希互异；单视图切换不改变另一视图、重复绑定原子拒绝、B resize 不改变 A、A 重绑定 spare/归还后 B 保持一致、厚度改动仅改变主图且捕获保持一致，reset 的四个原生读回 SHA256 完全复现初始值。每个活跃材质实例绑定当前拥有的采样目标及正确尺寸，10/100 个模板引用一致且可变实例身份各异。两个捕获停用时仍保留可复用的两个 RT（这是引擎已有契约），显示面板不冒充停用后的新捕获。100+1 玻璃槽均恢复外部纹理、原尺寸参数及光学向量。明确解除 mainCamera 并退休场景后，四个真实被替换/注销的捕获目标全部失效，scene 无效。不是把组件停用当资源销毁。

```sh
AIR_SDK_DIR=/path/to/source-bound-sdk CHROME_BIN=/path/to/chromium SOFTWARE_GPU=1 AIR_SCREENSHOTS=/tmp/ex10-run node tools/verify/upstream-public-transmission.cjs
```

此证据仅是 SwiftShader 上实际 native WebGL2 Legacy/Custom 的 unlit 场景、资源状态以及 draw call/有效相机记录，不是物理 GPU P95 或全任务书最终验收，不是 ray-traced 镜面。Custom 普通点光源黑色独立缺口尚未解决；WebGPU deferred scene-color transmission 没有伪降级。正式示例保持 draft；全局注册、最终同 SHA 验收由主执行者集成。截图内 UI 文案及读取像素仅属于本案例。

## S25 正式场景资源循环（634c9708）
增加官方共享 `installAssetLifecycle`、非消费型真实 hold 和用户“Release and rebuild glass”按钮。在不关闭 App/不丢失设备的情况下，实际禁用并解绑两捕获 owner，确认外部纹理参数恢复，再注销两个真正 RenderTexture；摘除旧 panel/mixed root 并销毁真实私有材质、GLTF资产、外部纹理。在正常游戏更新绘制钟上由官方 helper 实测 release 帧42,43／reacquire44,45，各2周期；重建当前共享 glass recipe 后 35/35 实际资源有效（旧24个对象失效和11个私有材质pass真实退场，leaked/errors空），原双相机主图/捕获四个SHA256均与 Reset 后逐字节一致。两原生 Legacy/Custom 路径 14个实UI状态/管线（原13+健康生命周期），最后Retire 6个被替换/注销capture RT全失效、scene无效。保持明确WebGPU后端能力边界。真实原始截图及完整schema receipt见 `evidence/s25-634c9708/`；source-bound 8ebc781f13ddcd7961d9992a6a4409b90de976ea06abcac3e7327feb66162291，1092/1092，Chromium158 SwiftShader，自然exit0。官方合规审计本例S25无finding；不以历史Gallery或物理设备验收冒充通过。
