# 风幕：Cocos AIR × tinyNeDO v3

这是独立 WebGPU 实验样例，不进入公开 Gallery 清单，不改变引擎的默认后端、公共 API 或 npm 包。使用 Cocos AIR 的原生 WebGPU 设备、场景时钟和会话生命周期；不创建第二个 adapter/device，不引入 Three.js。33×33 布帘使用上游 v3 FP32 求解、VT/EE 自接触、球碰撞、风和鼠标抓拽。

求解的 position 和同帧的 GPU 平滑 normal 直接充当原生 WebGPU 顶点流，不经 CPU 读回、逐帧上传，也不需要 GPU 间拷贝。求解、法线与绘制同一命令编码器，作为 AIR 的显式末端渲染；不是 AIR 通用 MeshRenderer 动态网格接口。正常一帧只上传参数。球与布共享深度附件。按下时用当前 GPU 顶点和三角形做命中检测，按住不重复读取；命中只异步回传 16 字节。点原来有布但现在已挪空的位置不会抓住布。示例最多每个已呈现帧模拟一次，且不尝试补算长时间落后的模拟步。

## 本地运行

在仓库根目录构建后通过 HTTP 提供仓库根目录：

```sh
npm run build
python3 -m http.server 7454 --bind 127.0.0.1
```

访问 http://127.0.0.1:7454/test/fixtures/tinynedo-curtain/ 。可以拖布面、调风、暂停、重置。需要浏览器 WebGPU 安全上下文和适配器，不支持时显示错误，不会换 CPU 或 WebGL2。固定步测试入口 `?manual` 不驱动实时动画。

## 专项回归

```sh
NODE_PATH=/path/to/playwright/node_modules AIR_EVIDENCE_BROWSER_EXECUTABLE=/path/to/chrome \
  node tools/verify/tinynedo-curtain.cjs
```

Linux 无头画布不支持真实呈现时，可设 `AIR_TINYNEDO_SOFTWARE=1` 使用与 AIR 共用同一真实 WebGPU API 设备的 SwiftShader 离屏目标，验证的是功能，不是真实画布或物理 GPU 帧率。除按下时的 16 字节命中结果之外，位置／法线／像素读回只出现在验证器中。检测屏幕像素、抓拽坐标、固定顶点、球体接触、与独立上游求解器的坐标差、同期法线、实例隔离、释放及无 GPU 明确拒绝。不跑默认 CI 的物理设备性能检查，也不承诺上游演示的 60 FPS。FP16、subgroups、Neo-Hookean 四面体和双向刚体耦合未纳入此版本。

上游 Apache-2.0 文件、NOTICE 和精确 Git blob 见 [vendor/UPSTREAM.json](./vendor/UPSTREAM.json)。仅给上游的 JS 求解器增加资源登记钩子，算法和权重不变。应用与展示是 AIR 实验接入。
