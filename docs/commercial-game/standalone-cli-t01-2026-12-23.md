# T01 独立 CLI 交付候选

2026-12-23，基于已集成 R12 SDK（源基线 f6f4d7d864100cd658a13520b0fc89245f8257f2）。

## 独立交付

- `tools/commercial-sdk/cli` 是单独的内部本地 npm CLI 分发目录，不扩大引擎 npm 包的默认运行面。
- `npm pack --offline --ignore-scripts` 生成 10 文件 CLI tarball；实际从新目录、新 npm cache、固定无可用 registry 安装它。独立安装本地 R12 SDK，不使用源码 checkout 或 workspace link。
- 参照 CLI README 的 init、npm install、npm test、doctor、build、serve、windows 路径。新项目 Crystal Trail 是 T01 的小型玩法验证模板，并非第四款标杆游戏。
- 两次独立构建的输出逐文件一致，固定 SDK tarball 和 bundle SHA-256；本地资源契约复制自已验证 D03/D05 共同模块（格式化后等价，CLI 包内保留独立副本）。
- 缺 SDK 文件、缺安装 SDK、SDK SHA 错误、缺 Electron ZIP、Electron SHA 错误、资源损坏全部非零退出；不产生标为成功的半成品。

## 实际云端结果

- Node 24，npm 本地离线安装，规则测试 2/2；浏览器真实 WebGL2 (Chromium 142 ANGLE SwiftShader) 800×600。
- 原生交互：按钮右移，键盘右移，冷关并使用原 profile 重启恢复 2/3；第三步胜利，Restart 恢复 0/3。Player X -2.55→-0.85→0.85→2.55。GPU 画布首步改变 4,942 像素，重启恢复与重置对照差异均为 0 像素。
- 两次正常 CLI serve 启动页面运行，HTTP 200 请求共 8 个，页面错误和外部请求为 0。
- Windows x64 使用官方固定 Electron 45.8.2 ZIP SHA-256 995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3；静态生成 CrystalTrail.exe，PE32+ x64，验证 72 个原始 runtime 文件字节完全相同，4 个游戏资源清单大小/哈希全部一致。CLI 输出未启动的 Windows 包，未调用 Steam。
- 此处是 T01 的分发、离线构建、Web 运行及静态目标包阶段验证。**没有 Windows x64 实际启动、物理 GPU、独立 Reviewer 正式签收，亦非商业授权完成。T01 仍 PARTIAL。** 模板 localStorage 是教学用途的同源保存，不宣称商业游戏持久化故障恢复（独立的 host save adapter 另有证据）。
