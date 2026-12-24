# R01 折光秘境真实渲染质量专项

基线 `f6f4d7d864100cd658a13520b0fc89245f8257f2`，普通 R12 消费包 SHA-256 `d49d3ac22a927cdf92ce6b92913b188a372fb9be5e60a37c058bd705273cc072`；运行 JS SHA `753a479bec1a31fef4bc362f00a6d255ae63abca263ab318c3704c461f779b18`。恢复已验证实际 18 关 C 业务源及异步加载/输入/音频叠加，全部来源包 SHA 核对。原 game.mjs SHA `5c00536b56e5921931aaf5725c6a3b0ad4fbf3f2a636d6d85e03d1039faa40e3`。规则 JS SHA `f1f3a5a859817b5b63bf08db815dd163336484e821207b38f2d6c0f0f921e754`、level-loader SHA `7614da966af78ae93e6faedd91478e33408f768b9ad94c318c8969a9cf32b333` 保持原样。18 个关卡 JSON 与存档规则不改。

## 根因
旧场景添加 Key Light（1800 lux）和 Fill Light（400 lux），普通方向灯在旧 Forward Pipeline 中只选最后挂载的灯作为 mainLight（`src/cocos/3d/lights/light-component.ts:292` 与 `src/cocos/render-scene/core/render-scene.ts:338`）。这不是两灯叠加。实际在原运行时直接读取 RenderScene.mainLight，确认 Fill Light、400 lux、2 个普通方向灯、阴影关闭。棋盘缺少真实层次，非模型色彩本身问题。V1 有局部光但仍保留第二方向灯，结果过暗；V2 移除补光后确认真主光及实际 shadowMap；V3 调整到更干净的色彩、棋盘边界和亮暗关系。

## 实施
- 唯一 Key Light 42000 lux，环境填充 10500；原相机、主光方向、每关定位保持。固定区域原生 1024 阴影贴图、PCF 9 样本；机关投影到棋盘，非所有棋砖都投影。
- 共用单位凸体顶底倒角棋砖 Mesh，60 个三角面，法线外向且闭合；顶部有真实反光边缘与厚度。基座仍保留原完整矩形，避免倒角后棋砖悬空。无新增 MeshRenderer 计数。
- 源、已满足光谱掩码的接收器局部 SphereLight，2.6 范围、最多四个；不按光束分段无界增加灯数。真实 native PBR、阴影和局部光，不作为光线输运物理模型；离散光路与过关条件不变。纯几何和 18 关真实规则光源选取 2/2。
- R4 便携内容仅 C 进 revision4，新 board-finish.mjs 被加入明确依赖；R3 仍可装载。实际 R3 32 项/R4 33 项、相同输入重建 manifest 一致。code pack 16458 B，audio/engine/levels 全部 pack hash 与资源 hash 不变；缺依赖、缺模块、损坏 code pack 均拒绝且不留目标目录。这是本地包，不是 SteamPipe 下载量/Windows/Steam 验收。

## 实际对照
Chromium 142/ANGLE SwiftShader WebGL2，1280×720 DPR1，真实鼠标/游戏状态。三主题相同 camera angle、状态、投影、存档字节与 HUD 像素逐一配对；保持光束、旋转、滑轨、接收/通关。直接读取唯一 mainLight=Key Light, illuminance=42000、mainShadow=true。对 Obsidian 完成态独立开关阴影：814 像素 RGB 任一通道差 >2，最大差52；恢复阴影后与打开时逐像素完全相同。Sphere 局部光关掉 2→0，13876 像素差 >2，最大差111，恢复后逐像素完全相同。HUD 始终零差，规则状态无修改。不是视觉主观评分、HDR/IBL/通用后处理或真实硬件帧率证据。

## R4 安装端与冷重启
实际 manifest-only 离线服务器挂载 33 资产，board-finish.mjs 实际 HTTP 200。安装端三主题的 7 个配对截图与相同源码逐像素完全一致；状态、角度、存档字节保持。Orbit 的原测量在帧更新前读取投影，出现一个旧矩阵读数，虽然真实截图一致。定向评估在三次原生 RAF 以后再读投影：800×450 下源码和安装端同一点均 x470.20716329474396/y303.6930683994619（设计坐标）；实际点击该投影位置两端均选中 A，状态匹配。不是引擎功能误报。R3 和 R4 在各自完整已校验的不可变目录内，通过同一 loopback origin 停旧服务、关浏览器、换已验证 R4 新服务、正常 profile 冷启动；真实 R3 关卡完成存档，R4 Continue 完全恢复同一状态与存档字节，且新模块确实被请求。没有在线更新器、SteamPipe 或跨主机恢复权限或结论。

## 最新全关卡回归
新 R01 profile 的真实鼠标 18/18 关完成，每次指令与独立 CJS 规则对照一致，实际 ending 18/18，native runtime/HTTP error=0。前12关以1280×720完成；进入高级关发现验证脚本导入的旧 CJS oracle 只有12 descriptors（最新实际业务数据有18，非引擎失败），前12与高级 oracle 前12内容逐项一致。纠正 oracle 后将前12真实运行取得的存档字节装入新 profile，真实 Continue 复验同一状态，再于800×450用同一 V3 代码完成后6关。明确为两段实际执行，非单次连续全关通过。此项与前述实际正常 profile 冷重启不同。原版本的独立场景体验、正式视觉风格目标、硬件性能/full matrix、Steam 发布、8h 仍保持待验。
