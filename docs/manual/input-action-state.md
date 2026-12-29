# 输入动作状态（Action State）

`createActionState` 是纯输入动作 reducer：把"某个物理输入源（按住的键 / 触点）"与"游戏动作"解耦。它不订阅任何事件通道（对引擎只有 `import type` 类型依赖）；事件接线由 `createActionInput` 适配器完成。共同合同见[端口缺口实施合同](../reference/port-gap-contracts.md)。

> 当前源码公开导出 reducer 与适配器，使用者显式选择后端并接线，bootstrap 不自动安装动作监听。Jest 通过原生派发和受控 DOM 测试；`air-action-input-s3-canvas-leave.json` 另有三浏览器×native/dom×默认/自定义 canvas 的12用例，验证真实协议键盘、鼠标和可信 touch tap。报告与剩余范围见[台账](../../ai/ledgers/port-gap-remediation.md)；混合设备取消、多指、hidden/blur 和最终安装包候选仍需补齐，不称完整发布验收。

## 词汇对应

native后端消费原生逐触点派发的 `event.touch`，不遍历整批 `getTouches()`；同批其他触点可能已被UI吞掉。测试注入的多指/部分UI命中配方见[测试输入](test-input-injection.md)。

计划里的 continuous/press 两类使用语义在本实现中的便利形式：

- `mode: 'button'`（默认）＝ press 型离散动作：inactive→active 产生一次 press 边沿；持续按住用 `held()` 查询（continuous 持续语义）。
- `mode: 'axis'` ＝ 连续模拟量：只有 `held()` 与 `axis()`（贡献值之和截断到 [-1,1]），不产生 press/release 边沿。
- 有序 transition 合同由 `consumeTick().transitions` 承担（见下），不是靠 `pressed[]/released[]` 便利 flag。

## 声明动作

```ts
import { createActionState, createActionInput, createSessionGate, KeyCode } from 'cocosair';

const state = createActionState({
    actions: {
        fire: { sources: [{ backend: 'dom', physicalCode: 'KeyF' }] },
        jump: { sources: [{ backend: 'dom', physicalCode: 'Space' }] },
        moveX: { mode: 'axis', sources: [
            { source: { backend: 'dom', physicalCode: 'ArrowLeft' }, value: -1 },
            { source: { backend: 'dom', physicalCode: 'ArrowRight' }, value: 1 },
        ] },
        touch: { sources: [{ backend: 'dom', pointerId: '*' }] }, // 动态指针用模式绑定
    },
});
```

- 一个动作持有 source 集合（或语义）：释放其中一个键/触点只移除该 source，绝不误置 `held=false`。别名键（`'KeyA'` 与 `KeyCode.KEY_A`）是不同 source，永不混同。
- 运行期校验（稳定 `AIR_E_*` 错误，见下）：source 缺 backend/身份字段、把声明期模式（`pointerId:'*'`）当运行期 source、非有限 value（NaN/Infinity）一律拒绝，不污染查询；未知动作名（拼错）在任何查询/派发上一致抛 `AIR_E_UNKNOWN_ACTION`。
- reducer 对外只读数据（`actions`、`heldSources()`、`consumeTick()` 的 transitions、`lastReset()`）均为冻结拷贝，改写快照不影响内部状态。

## 消费边沿（有序 transition 合同）

```ts
const tick = state.consumeTick(); // 每个业务 tick 调一次
if (state.pressed('jump')) doJump();      // 便利 flag（首现去重）
if (state.released('fire')) stopFire();
if (state.axis('moveX') < 0) walkLeft();
for (const t of tick.transitions) { /* 有序、不去重：同动作 press→release→press 保留三项 */ }
```

- `consumeTick()` 返回 `transitions[]`（队列顺序、不去重、携带具体 source）与去重的 `pressed[]/released[]` 便利 flag；0 tick 的快按快放保留到下一次消费，不丢失；无新事件时重复调用返回空，不重放。
- `held()` 随时反映实时状态；多 source 时只在最后一个 source 释放时才落到 false。
- 已活跃 source 的重复 press（按键 repeat）不产生新 press，也不重新武装。
- reducer 不含时钟；业务 accumulator 与测试用 `createStepClock` 互不替代。

## 接线事件（二选一后端）

```ts
const gate = createSessionGate();  // 可选：会话准入门（PG-30 连接点）
const input = createActionInput({
    state,
    backend: 'dom',                // 本页声明使用 dom；native 要改用 KeyCode 身份（如 KeyCode.SPACE）
    canvas,                        // dom 必填且显式传入；native 仅作焦点目标
    session: gate,                 // 缺省恒准入
});
input.attach();                    // 幂等；不抢焦点
gate.activate();                   // Start/Resume 开启会话（触发 reset('restart')，撤销旧代次）
input.requestFocus();              // 仅 Start/Resume 显式调用
```

- **后端不混用**：动作声明里的 source 绑定可以覆盖多条通道，但每个适配器只订阅一个后端；键盘事件只会来自 attach 的那一路（native 走引擎 `KeyCode`，dom 走 `KeyboardEvent.code`），不会因另一路的绑定产生双计数。
- `native` 消费已启动的引擎输入：应用先 `await createAirApp(...)`，该入口负责所选 canvas 的 PAL 绑定；`adapter.attach()` 只把动作订阅接到引擎 `input`，不能代替应用启动。单纯 import 不再安装 PAL 键鼠触监听。应用无需也不应调用内部 `screenAdapter.bindCanvas()`；只有直接加载 PAL 的内部测试夹具显式模拟这一步。
- `native` 保持引擎既有鼠标转 TOUCH 通道（不重建平行通道）；`dom` 键盘监听 `window` 捕获阶段（先于 canvas 屏蔽），指针走 PointerEvent（不支持的环境退化 mouse+touch 单路，绝不双路订阅）。
- `SceneStack` 转场期间，同画布的 DOM 动作适配器不接纳新的鼠标或触摸按下。已按住的触点若在转场中结束或取消，只清理该指针，不产生玩法释放事件。键盘与其他画布不受这条规则影响。
- editable（input/textarea/select/contentEditable）中的 keydown 不准入：dom 检查 `event.target`；native 以 PAL rawEvent.target 为主、`document.activeElement` 兜底的显式检查保证。已持有 source 的 keyup 仍释放：native 用 PAL 同一物理键码表在 window capture 做释放清理，因焦点移走而未到 canvas 的 keyup 也不残留。它不接纳第二条 keydown 通道、不派发第二次引擎事件；重复释放幂等。
- 鼠标离开 canvas 时释放该鼠标 source，其他键、HUD 和触点继续持有。鼠标在 canvas 外的抬起仍有 window 释放清理；浏览器协议坐标移出整个窗口不等于物理操作系统已派发离窗事件。
- 会话退役：`gate.deactivate()` 触发 onChange 订阅，适配器**立即** `reset('deactivate')`（不等下一个输入事件）；`activate()` 新代次触发 `reset('restart')` 撤销旧代次残留。外部自有 gate 未实现 `onChange/offChange` 时结构兼容，仅做准入门，清场由调用方负责。
- 失焦/隐藏订阅对两种后端一致安装（native 后端同样按因 `blur`/`hidden` reset），detach 精确对称清理；`pause`/`restart`/`deactivate` 由调用方显式 reset。`reset` 不增删监听器，100 次 restart 后监听器仍在基准。
- DOM 适配器默认不 `preventDefault`；native 保留 PAL 对 canvas 的原有 stop/prevent 行为，不抢编辑控件焦点。

## 生命周期与错误

暂停和退回菜单时用 `gate.deactivate('pause')` 或 `gate.deactivate('menu')`，立即清空输入并停止准入；只调用 `reset('pause')` 会清空当前按键，但不会阻止后续按键再次进入。恢复或重开时 `gate.activate()` 开启新代次，再显式 `requestFocus()`。失焦/隐藏只负责清空输入，不会自动暂停应用模型。

固定步长由业务模拟维护：每步使用 `1 / 60` 秒，暂停时不积累待追赶时间；重开要同时清空 accumulator、实体、冷却、目标和计分。动作适配器不替应用重置这些状态。原生动画、tween 或引擎计时器若也要冻结，应同步控制 `game.pause()/resume()`，而不是只停止模型移动。

状态同步不要覆盖节点的固有尺寸：保留创建时的基础 scale，动画比例乘在基础 scale 上。程序化网格游戏不使用 Spine 时，未部署 Spine 资产的提示不阻塞该游戏；需要 Spine 的项目仍须按[资产来源说明](../notes/spine-asset-sourcing.md)部署真实运行时。

- `attach()`/`detach()` 幂等；`detach()` 只做结构解绑并保留 reducer 状态。
- **`dispose()` 是终态**：reset('dispose') + detach + 解绑 gate 订阅；dispose 后再 `attach()` 抛 `AIR_E_DISPOSED`（不可重入安装、不泄漏监听），`reset()`/`requestFocus()` 为文档化 no-op。需要重新使用就创建新适配器。
- 稳定错误码：`AIR_E_INVALID_SOURCE`（source 身份不合法）、`AIR_E_INVALID_VALUE`（非有限数值）、`AIR_E_UNKNOWN_ACTION`（未声明动作名）、`AIR_E_DISPOSED`（dispose 后 attach）。

## HUD 显式 press/release

HUD 按钮不要依赖全局触点归属：用自己的 source 显式调用，避免"全局 touch 不知绑哪个动作"。

```ts
button.on(TOUCH_START, () => state.press('fire', { backend: 'manual', pointerId: buttonId }));
button.on(TOUCH_END,   () => state.release('fire', { backend: 'manual', pointerId: buttonId }));
```

`manual` source 与系统键/触点互不干扰；释放一个 HUD source 不清键盘或其它触点。

## 诊断检查器（可选，默认关闭）

`tools/debug/input-inspector.ts` 提供只读快照：默认 disabled、最多 80 条环形缓冲、至多 2Hz、不记录文本/密码/全页面按键、不持久化、不联网；诊断开关不改变任何动作计数。该模块属于开发工具，默认运行时不引入。

所有返回快照及嵌套 source 均冻结。旧 `snapshot(true)` 参数不会越过2Hz上限，`clear()`和开关切换也不重置节流窗口；非法采样频率或容量抛 `AIR_E_INSPECTOR_OPTIONS`。

## 边界

三浏览器×两后端×默认/自定义canvas的组合序列已验证：可信协议键鼠与显式合成多触点共存，释放鼠标或取消一个触点不清其他source；native UI吞掉的触点不进入全局动作。DOM后端仅读自己的DOM通道，不继承原生UI吞噬规则。HUD移焦不清键盘owner，editable中已持有keyup仍释放，100个repeat只出首次press，100次restart/generation仍能收键。

多指取消及blur/hidden注入均明确标记SYNTHETIC；不是物理设备或后台OS输入认证。无头浏览器打开另一个标签没有产生document.hidden，因此真实后台切换仍为NOT_RUN，不能拿合成visibilitychange替代。运行结果和最终候选范围见台账。

Lead S23另测Chromium原生冻结/恢复及最小化/还原命令：页面仍为visible，未产生可信visibilitychange。冻结不是隐藏；这份环境校准不能作为hidden时清场的验收证据。

- 结合 `createAirApp` 可将适配器绑定 `app.session`，并用 `app.session.own(() => input.dispose())` 归还监听器。`releaseScene` 失活会立即清状态，随后清理解绑；新场景使用新 scope 和新适配器。
- 会话所有权、releaseScene/close 范围由 PG-30 定义；`AirActionSessionGate` 是它的连接点，不代替会话管理。

## 商业游戏输入上下文与标准手柄

`replaceActionInputBindings(state, bindings)` 更换同一个 reducer 上 native/dom 键鼠和指针路由（未列出的动作解除这些路由），不会替换动作 mode，也保留 manual/HUD 输入。冲突控制及指针通配冲突在提交前拒绝，失败不改变当前路由；成功时撤销旧 native/dom 按住和待消费边沿，需要再次真实按下。DOM repeat 不会重新武装新绑定。初始 `createActionState` 的原有多动作绑定合同保持不变；严格冲突检查只应用于显式替换 API。

`createGamepadActionInput` 显式创建标准手柄适配器，与现有 `createActionInput` 共用 reducer，而不是建立第二套动作状态机。业务在每次输入采样后消费动作边沿：

```ts
import {
    createActionState, createActionInput, createGamepadActionInput,
    replaceActionInputBindings,
} from 'cocosair';

const state = createActionState({
    actions: { confirm: {}, jump: {}, moveX: { mode: 'axis' } },
});
const keyboard = createActionInput({ state, backend: 'dom', canvas });
keyboard.attach();
const controller = createGamepadActionInput({
    state, context: 'game',
    contexts: {
        game: [
            { action: 'jump', control: 'button', index: 0 },
            { action: 'moveX', control: 'axis', index: 0, deadZone: 0.2 },
        ],
        menu: [{ action: 'confirm', control: 'button', index: 0 }],
    },
});

function enterMenu() {
    // 在同一业务 tick 内更新两类路由。
    replaceActionInputBindings(state, {
        confirm: [{ backend: 'dom', physicalCode: 'Enter' }],
    });
    controller.setContext('menu');
}

function inputTick() {
    controller.sample();
    return state.consumeTick();
}
```

- `rebind(context, action, bindings)` 原子替换指定动作的手柄绑定；同一上下文重复使用相同 slot/control 会拒绝。绑定初始上下文切换、断开重接和失焦后必须先观测到中立再触发，防止按住 Confirm 时跨菜单自动选择。未收到设备事件、轮询也未观测到空 slot 时，浏览器无法可靠判定物理手柄替换。
- 仅支持标准 Web Gamepad 映射；非标准布局不猜测。轴使用一维死区并线性重映射，按钮使用阈值；多个手柄的 source 隔离，轴贡献由已有 reducer 合计。
- 窗口失焦或文档隐藏时撤销手柄贡献，恢复时由业务显式 `resume()`，再观测中立。可传入 session 的 active 检查；结束时 `dispose()` 解除事件与本适配器的 source。
- `supportsDualRumble(slot)` 仅检查标准手柄声明的能力，不发出震动、不承诺设备执行效果；没有声明则返回 false。
- 当前源级/浏览器模拟控制器验证不能代替 Windows、Steam Input 或真 Xbox 手柄验收。

## 原生 Button 的菜单焦点与模态层

`createMenuFocus` 不创建额外的 UI 系统：它管理现有 `Button` 的逻辑 ID、键鼠/手柄动作和原生点击的单一业务回调。每个菜单层可声明首选焦点、失效后备选和返回处理。

```ts
const menu = createMenuFocus({
    focusChanged: (item, layerId) => {
        // 业务将可见焦点框移到 item.button.node；item=null 时隐藏。
    },
});
// 先启动场景，确保 Button 已进入 activeInHierarchy。
menu.open({
    id: 'main',
    items: [
        { id: 'start', button: startButton, activate: startGame },
        { id: 'settings', button: settingsButton, activate: openSettings },
    ],
    initial: 'settings',
    fallback: 'start',
});
function inputTick() {
    controller.sample();
    menu.consume(state.consumeTick());
}
app.session.own(() => menu.dispose(), 'menu-focus');
```

- 默认动作名为 previous/next/confirm/back，动作映射由既有 ActionState 负责。用 `open` / `close` 管理子层，返回只处理最上层。切换输入上下文时调用手柄适配器的 setContext；该适配器负责已按住的按钮先回到中立再武装。
- 一次 consume 最多执行一个逻辑菜单命令；指针由原生 Button CLICK 负责，忽略带 pointerId 的映射动作，避免重复触发。业务使用唯一 activate 回调，不额外注册执行同一命令的 clickEvents。键盘确认不伪造原生点击事件。
- 父层重建时调用 `replace`（ID 与原层相同），关闭子层后按逻辑控件 ID 恢复有效焦点，否则使用可用 fallback；禁用、隐藏、待销毁节点不参与导航。若焦点失效，先恢复可见后备项，不把同一次确认执行到新目标。无可用控件时清空焦点，返回仍可调用。
- 若 `focusChanged` 在一次点击或确认期间同步 `replace` 当前层，即使复用同一个 Button 和逻辑 ID，也不执行旧命令或转发到新命令；下次输入才执行新命令。
- UI 状态变化后可调用 refresh；focusChanged 负责绘制可辨识的焦点框。当前焦点路由不声称 Canvas 屏幕阅读器或 Windows DPI 实机无障碍认证。
