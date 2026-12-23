# R03 真实角色动作与动画事件专项

- 基线：`f6f4d7d864100cd658a13520b0fc89245f8257f2`；R12 消费包 SHA-256 `d49d3ac22a927cdf92ce6b92913b188a372fb9be5e60a37c058bd705273cc072`；实际普通 SDK JS SHA-256 `753a479bec1a31fef4bc362f00a6d255ae63abca263ab318c3704c461f779b18`。
- Chromium 142，真实 WebGL2、ANGLE/SwiftShader 软件 GPU；800×600，原生鼠标控制与实际 native step clock，并读取骨骼变换/动画状态，而非 mock 或仅 UI 模拟。三款原业务游戏规则、资源均不改。
- 既有 `anim-position` 原始行为检查 29/29；`anim-rotation`、`skinned-animation` 真实页面打开及截图，无运行异常（不等于完整契约）。`animated-character-showcase` 实际 24 骨骼两角色，共享 Mesh，A Walk/B Idle 独立，销毁 A 剩 1，Reset 恢复 2；两种 glTF contract（Fox/Morph）实测暂停 A、B 继续、恢复；B one-shot FINISHED 仅一次，A 继续循环。Morph 实际权重变化，暂停 A 权重不变。
- 初次用 Node TypeScript strip 的测试服务未移除隐式 type-only import，既有角色样例误报 GLTFInstance 不存在；换项目锁定的 TS 4.9 transpileModule 后样例实际通过。不是引擎缺失导出。
- 新增 `examples/gltf-animation-contract/action-lab.html` 独立业务动作训练（Fox CC0/CC BY 4.0 许可已随原样例提供，不新增外部资源）。Survey/Walk/Run 三条原生 GLB 真实动作；A Idle→Walk 混合（0.6/0.4）、Walk 循环帧事件、独立暂停恢复、Dash 单次效果/完成→Idle、重复按键不重武装、中断旧事件被拒绝；B 始终独立 Walk。
- 真缺口复现：业务把原生 crossFade 当作新一轮动作会有错误。中断后立即重新 Dash 时，原生复用仍活跃的 Run 状态，旧/新 time 均为 0.2s；新的一次逻辑动作应在零点。仅该情况使用 native play 明确重启；实测相同条件旧 0.2 → 新 0.0s，重新完成时只增 1 次效果和 1 次完成。正常 fresh 状态保留混合。另实测 outgoing Run 在淡出过程中发出帧事件，gate 拒绝玩法副作用。保持原生全局实现不变，因为允许淡出采样是 CrossFade 合法行为。
- 当前专项不是完整游戏角色状态图、任意跨线程事件保证、Root Motion、IK、全动作资产、真实硬件性能及 8h。未经发布、未远端写入。实际截图和原始状态记录附证据包。
- 生命周期追加实测：把 Animation.stop 放在 session scope 异步清理回调产生 null stop（原 native scene 已先释放），记录失败回执；修复为显式 close 在活跃实例时先 dispose，scope 只释放拥有的 asset/mesh/material 并统一解除 DOM 监听，不在已销毁组件上 stop。最终实际 close status released、completed 1、pending/failures 0、11/11 所拥有资源 isValid=false、controlsReleased=true。isValid 和释放回执不等于 GPU 显存测量。
- 最终新训练 17/17 实际浏览器检查，TypeScript 4.9 消费包声明 strict noEmit 通过。原始来源 GLB SHA d97044e701822bac5a62696459b27d7b375aada5de8574ed4362edbba94771f7（原样例路径，不额外分发）；两种 glTF 原例中循环 A 继续、单次 B 完成1次且后续时钟不变。截图原生渲染已目检。
