# R04 物理后端复验（2026-12-23）

基线 `f6f4d7d864100cd658a13520b0fc89245f8257f2` 加八个 R10 与一个 R11 的既有 SDK 补丁；可选构建为默认功能 + `physics-box3d`，JS SHA-256 `925791b25e0f04afa4ce83b524daa51c5022390b1a6ec252eb2a3c8ea97f8599`。138项原生锁定输入及1097项源码绑定均匹配；不更改原始资格收据。真实 Chrome142 SwiftShader WebGL2，非实体 GPU。

| 后端 | 选择与定位 | 当前构建实测 | 边界 |
|---|---|---|---|
| Box2D JS | 默认2D | 原仓库 physics-2d-collision 实际点击，490定步，77个契约检查 | 不是整个浏览器矩阵 |
| Box2D 3.2 WASM | physics2D: box2d-v3-wasm | 实际原生WASM，原仓库集成脚本59/59；落体、接触/触发、过滤、射线/AABB/点查询、关节和释放 | 未跑整个官方样例和物理鼠标拖拽验收 |
| builtin | 默认3D；离散检测，不积分 | physics-3d-basic实际307个检查 | 不是完整动力学或CCD |
| Cannon | physics: cannon | physics-3d-collision实际31个检查，180步，两个球稳定叠放，接触与射线 | 未宣称CCD或角色控制器等价 |
| Box3D ST | physics: box3d，构建明确选择 | 270步CCD/接触/射线，480步触发，3种过滤往返，100砖294原生步全部休眠且有限值；另分场实测重置、暂停、真实明确关闭、模块零计数 | 仅三个速度各1个CCD样本；EX01/EX05完整验收、MT、跨浏览器/硬件及长期压力未完成。两个角色控制器明确未实现 |
| Ammo/PhysX | feature unit 声明存在，不是当前公开 createAirApp 默认可选后端 | 本轮未构建/运行 | 不用作当前验收替代 |

源码定位：`src/air/app.ts:105-111`，`src/air/bootstrap.ts:253`，`src/air/physics/box3d/unsupported.ts:27-28`，`src/air/physics/box3d/registration.ts`（未覆盖角色控制器），`docs/manual/physics-2d-and-3d.md`；原例数值契约 `tools/verify/browser-matrix-contract.json` 未改。

压力第一轮180秒未达240步，实际175步全体休眠；第二轮900×600及420秒上限，真实294步采样达标，暂停UI自动化超时。第三轮独立100砖场真实鼠标重置（旧节点销毁）和暂停（81步不前进），关闭控件在折叠诊断区域，驱动未展开导致未生效；第四轮明确展开区域并真实点击关闭，收据 released、原生模块 terminal/baseline 零。不同场次明确分开，不宣称同一个连续压力→关闭运行。没有修改物理参数/速度以弥补云端渲染慢。源测试 79/79；原先1条失败源于格式敏感正则，测试补丁只允许空白，并加强清理顺序索引正值检查。

结论：完成本轮当前构建真实软件GPU功能验收范围，R04仍为部分验证，未完成上述整体矩阵/长期/设备门禁；商业SDK整体不签收。
