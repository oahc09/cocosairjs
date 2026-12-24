# D12 上游更新执行台账（候选）

基线 `f6f4d7d864100cd658a13520b0fc89245f8257f2`。任务来源为 2026-12-16 Web 引擎技术报告恢复版与同日原始聊天的已核对条目。本台账区分正式源码改动、实验和仍待真实集成的事项。

| 专项                  | 本候选实际内容                                                                              | 仍需验证                                                             |
| --------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| D12-01 异步 Shader    | 解除两层失败初始化 Promise 锁；独立 Node Worker 实际加载冻结 WASM、双阶段哈希对照及错误恢复 | 浏览器 Worker、真实 Shader 缓存集成、20/100/200 变体帧时间与设备丢失 |
| D12-02 体素 GI        | 独立 DDA/渐进 L2 SH CPU 参考，采用已有 Cocos 7 vec4 packing                                 | WebGPU voxel bake 与运行时接入、真实场景                             |
| D12-03 TAAU           | 独立 Lanczos2/历史/深度 CPU 参考，50/67/100% 比例                                           | WebGPU TAAU pass、运动向量、真实输出和原生 UI                        |
| D12-04 GPU Buffer/HDR | owner-bound `copyFrom`、明确队列边界与原 owner 退役、R11G11B10F 双向映射和 feature 协商     | 真 WebGPU 字节读回、设备/Firefox、真实 GPU 时间                      |
| D12-05 Spark/glTF     | 修复省略 strength 时合法 glTF 高光色丢失；查到不同相机已有独立排序对象                      | Spark 两相机真实首次排序及离屏截图、sRGB 真实采样                    |
| D12-06 物理/镜头      | 2D 固定步长精确边界；键盘已有同 canvas 监听回归                                             | 实际 Box2D 轨迹、镜头分帧对照、不覆盖现有 Benchmark                  |
| D12-07 Lens Flare     | 调研复用当前 HDR Bloom 金字塔的独立 ghost/halo 方案                                         | 真正 opt-in shader 实现、编译、不同视口与透明高亮、资源释放          |
| D12-08 Shader 缓存    | 数字宏零值和 uber variant key 碰撞修复                                                      | 动态光照 100 Mesh 真实浏览器切换及首帧                               |
| D12-09 Agent          | 现 shader 入口证据绑定、独立受审核 ESM 生命周期 primitive，保留 D10 实际边界                | 新 SDK 编译后的真实 GPU probe、Runner 正式集成                       |
| D12-10 LOD/动画/Blit  | 修复 seek 虚假 LASTFRAME、循环子区间取样与零长范围；CodeFirst screen pass 已有独立材质      | LOD dither + shadow，Blit 原生不同 SubShader 实际状态                |

本候选不改变默认 WebGL2、Benchmark 冻结基线、现有 TAA/FSR 默认路径或正式例程。CPU 引擎参考与 Node Worker 见证不等同于真实 GPU 运行。历史 D10 运行凭据保持。
