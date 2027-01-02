# EX01 Shader Loading Laboratory • 2027-01-01

同一个真实用户可操作页面有 WebGL2 变体图谱和 WebGPU 异步 Pipeline 两个独立原生路径。由仓库根目录 HTTP 静态服务打开 `examples/shader-loading-laboratory/index.html`；Run 运行、Cancel subscriber 取消一份独立订阅、Release hold 释放实验门控、Retire 执行清理、Reset/retry 重新加载同一配方。原始程序化纹理与粒子初始数据都是真实 HTTP 加载资产。实验门控不冒充驱动耗时；验收 server 对 WebGL2 slow/timeout 实际延迟响应 750ms。

引擎基线 `13e22428260e8963b4be0d41dfaa8d7577953bbc`，compiler-map 1092 条 source binding 逐项核对，SDK SHA256 `b047226ea5b50121e503faa50487846350ebfdb0acba35c400e51f915fbff476`。Chromium 158 / SwiftShader。真实页面 10/10 模式通过（含预期拒绝/超时）。另外实际点击 Reset 后两条冷配方原始读回完整 SHA256 逐字节相同。19 张整页/渲染区域截图和完整 receipt 在 `evidence/`。执行自然退出码 0。

## WebGL2

| 原创宏变体数 | GL compileShader / linkProgram | 首帧 draw / 独立实际 linked Program | native tile 中心 / compositor 对照 |
|---:|---:|---:|---:|
| 20 | 40 / 20 | 21 / 20 | 20/20 |
| 100 | 200 / 100 | 101 / 100 | 100/100 |
| 200 | 400 / 200 | 201 / 200 | 200/200 |

8 个实际布尔宏，200 个合法组合均被 draw 消费；额外独立 Material 同键命中，在相同 tile 重画但没有增加原生 program。初始化 Material 不是 shader 编译成功，GL 实际延迟编译到首次 draw。提交前没有预热及后续帧替换；首帧 ordinal=1，glGetError=0，所有 tile 中心 GPU RGBA 与独立 CPU 颜色公式误差≤3，再由 Playwright 实际 compositor screenshot 匹配原始读回（每个 tile 同样≤3，截图后 ordinal 仍=1）。

- 冷态真实 AssetBank 两队列共享一次 HTTP 请求、同一解码 ImageAsset、2 refs。
- 慢加载实际 HTTP 延迟 750ms，订阅 A 取消/B 完成，1 ref，原始读回 SHA256 与 20 冷图一致。
- 300ms caller 超时，0 原生 scene draw、bank size/inFlight=0；底层 I/O 本身不可取消，不声称网络层中止或全驱动缓存为空。
- 真实 GLSL 编译器拒绝故意未声明的本项目实验符号，捕获原生诊断、0 完成帧；不替换为正常材质伪通过。
- 释放后所有示例拥有的资源已失效、scene 无效、bank size/inFlight=0；app 官方清理 receipt 无 pending/failures。

## WebGPU

由真实 JSON 资产初始化 48 个确定性粒子（768B 初始状态）。实际 native createComputePipelineAsync/createRenderPipelineAsync 的正常调用，门控在调用前，计数区分请求与真正转交 native；两订阅共享 3 compute + 2 render tasks。慢场景取消 A 时 B 仍 pending，终态 1/0，实际 native calls=0、buffer allocations=0，释放门控后 B 成功。相同 ready key 新建 field 不重复编译；修改 RT 格式仅 +2 render、compute 不变。故意构造本场景无效 entrypoint，由原生 GPUPipelineError 拒绝，同键正常重试真实成功，未伪造 throw。独立 fault 场景两个同键订阅均失败，恢复成功。超时两份订阅各只结算一次 cancelled、0 buffers 与 0 提交，随后释放门控，不声称能撤销 native 已发起的工作。

冷/慢/故障重试以及实际 Reset 之后，0 simulation ticks 的真实 GPU render attachment 读回均 SHA256 `2733f6274ec90c4759564a047091662f782da595317af416480ee304e852d6f4`，5386 个 bright 像素；外部 compositor screenshot 按 native preview 像素采样每次 394/394 一致（≤3）。preview 只是 RGBA readback 显示，不是 WebGPU 硬件显示器直接 presentation；清理 field.info.disposed=true、两个 owned GPU target/buffer destroy 已调用、AssetBank 空、app receipt 无 pending/failures。

```sh
AIR_SDK_DIR=/path/to/source-bound-sdk CHROME_BIN=/path/to/chromium AIR_SCREENSHOTS=/tmp/ex01-run node examples/shader-loading-laboratory/verify-browser.cjs
```

证据范围：真实软件 GPU，单个原生 GLSL 宏 effect 图谱、实际粒子多 pass Pipeline 局部生命周期。不是所有引擎 shader/material/PSO 矩阵完成，不等同物理帧率、移动设备 P95、跨浏览器 Firefox/WebKit、独立正式签收。案例保持 draft，全局注册和最终同 SHA 复验由主执行者集成。

## S25正式资源生命周期（634c9708）
默认Gallery入口自动执行真实20变体冷场景并暴露非消费型hold（手动入口 `?backend=webgl2&manual=1`／WebGPU同参数保留任意场景操作）；successful 模式新增 Release and rebuild resources，调用官方 `installAssetLifecycle`，失败和超时不假称可回收资源。GL2摘除21真实节点，销毁原mesh/effect/material/texture等及AssetBank载入的图像并重取46份真实资源；官方正常自动director update→draw phase release[1,2]/reacquire[4,5]，46旧全部失效／46新有效，0泄漏、0错误。GPU实际保存各format的5份 native field 和真实JSON asset，raw target+readback buffer每次绘制后即真实destroy，S25释放JSON（refcount0／bank0）并dispose5 field，再重新真实加载JSON及取得5个对应format field，原 native draw结果相同；正常scene camera使官方helper观察真正自动更新绘制（release[0,1]/reacquire[3,4]），6/6旧真实释放／6/6新有效，无错误泄漏。两路径 lifecycle 后原始native readback SHA256和独立compositor PNG像素字节全等，原10种用户模式、真实故障/超时及0-tick粒子验证仍全部自然exit0；另外Gallery默认auto20真实hold46、直接调用官方hook及最终close自然通过，不需伪造点击。每轮通过后真正资源释放。原生 source binding 1092/1092, SDK SHA256 `8ebc781f13ddcd7961d9992a6a4409b90de976ea06abcac3e7327feb66162291`，Chromium158 SwiftShader，24张新原始图片及正式schema/实际截图对照见 evidence/s25-634c9708。EX01/03/10三个示例S25审计 findings 空，其他历史全Gallery证据未替换、不宣称物理设备通过。
