# API 契约清单 — 农场导入面首批 12 个（D10-10）

> 目的：以电子农场经营（背屏 364×384、code-first、无 Editor/场景文件）实际导入面为
> 样本，为首批 12 个 API 契约提供可执行的行为实证。每契约至少一正一负断言。
> `apiId` 与 `docs/example-api-inventory.json` 的 `units` 键逐字一致，不造新 API 名。
> 本清单只引用既有 example / skill，不改 Skill 约束与索引。

## 执行方式与边界

- 测试文件：`test/contract/api-contracts-farm-surface.test.ts`（12 个用例、69 处 `expect(`）。
- 运行：`npx jest test/contract/api-contracts-farm-surface.test.ts`，复用既有
  jest + jsdom + HEADLESS（`renderMode: 3`、EmptyDevice，见 `test/setup-engine.js`）
  设施，真实导入公共入口 `../../src` 并执行引擎 API，断言返回值 / 状态 / 交互效果。
- CPU/headless 边界：不证明真实 WebGL2 像素呈现、GPU 上传、浏览器指针命中测试
  或真机帧率。`tools/examples/coverage-report.cjs` 的 claimed / attested / verified
  语义不变，本清单的 PASS 不冒充 example 浏览器证据的 verified。
- Button 私有触摸入口（`_onTouchBegan` / `_onTouchEnded`）仅用于 headless 驱动，
  与既有 `test/unit/upstream-ui-font.test.ts` 的已登记路径相同。

## 复用的现有结构

- example 规格：`examples/<id>/example.json` 的 `api.claims` 与
  `docs/example-api-inventory.json`（下表 claimed 数为 `examples/files.json`
  中声明该 apiId 的示例数，共 203 例）；未新建平行规格体系。
- 覆盖门禁：`npm run verify:api-coverage -- --check`（只读比较，见
  `docs/reference/npm-scripts.md`；默认无 `--check` 会重写
  `docs/api-coverage-report.json`，本次未运行写模式）。
- skills：仅引用各 `SKILL.md` 的 Reference map 归属，未修改 skills，未运行
  `tools/skills/gen-index.cjs`。
- 既有测试模式：`smoke-01-bootstrap` / `smoke-02-scene`（createAirApp + Scene）、
  `smoke-03-runtime-asset`（Texture2D/ImageAsset/Material）、
  `port-gap-orthographic-width`（Camera.orthoWidth 负例）、
  `air-agent-pain-points`（MeshRenderer 在 Canvas 下警告）、
  `air-content-size-fitter`（Sprite/SpriteFrame 尺寸）、
  `upstream-ui-font`（Button CLICK 注册表）。

## 契约表

状态口径：PASS = 本次 headless 实跑通过；BLOCKED / NOT_RUN 如实标注，不以
claimed 冒充。负例类型区分「拒绝/报错」与「守卫归一化/回退」（后者是引擎
既有行为，不伪装成抛错）。

| #   | apiId                                       | 源码符号                                                                                                                             | 测试用例（同文件）                                                                                                                | 正断言                                                                            | 负断言                                                                                                                      | 关联 example（claimed 数 / 代表）                                                    | 关联 skill                                               | 状态             |
| --- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------- | ---------------- |
| 1   | `createAirApp`                              | `src/air/bootstrap.ts:213`                                                                                                           | `1 createAirApp: invalid canvas rejects, HEADLESS init succeeds, conflicting options reject`                                      | HEADLESS 初始化返回 app、`game.inited=true`、同配置复用同一 app                   | 缺失 canvas 以 `AIR_E_CANVAS` 拒绝且不毒化单例；改配置第二次调用以 `AIR_E_APP_CONFLICT` 拒绝                                | 170 / `hello-cube` 等                                                                | `cocosair-application`                                   | PASS             |
| 2   | `Scene`                                     | `src/cocos/scene-graph/scene.ts:45`                                                                                                  | `2 Scene: runs as director scene with named children; addComponent on Scene throws`                                               | `app.run(scene)` 后 `director.getScene()` 为该场景、子节点 `scene` 指向它         | Scene 上 `addComponent` 抛错（明确不支持）；不存在的子节点名返回 `null`                                                     | 151 / `camera` 等                                                                    | `cocosair-scene-graph`                                   | PASS             |
| 3   | `Node`                                      | `src/cocos/scene-graph/node.ts:116`                                                                                                  | `3 Node: hierarchy, transform and component lookup; unknown component name throws`                                                | 父子层级、位置、组件挂载/查找、`removeFromParent`                                 | 未知组件名 `addComponent` 抛 `TypeError`；空名查找与缺失组件返回 `null`                                                     | 161 / `hello-cube` 等                                                                | `cocosair-scene-graph`                                   | PASS             |
| 4   | `Canvas`                                    | `src/cocos/2d/framework/canvas.ts:59`                                                                                                | `4 Canvas: binds cameraComponent; alignCanvasWithScreen=false opts out of camera resize`                                          | `cameraComponent` 绑定/解绑生效                                                   | `alignCanvasWithScreen=false` 时绑定相机不改写自定 `orthoHeight`（明确 opt-out）                                            | 12 / `ui-components` 等                                                              | `cocosair-ui-2d`                                         | PASS             |
| 5   | `Camera`                                    | `src/cocos/misc/camera-component.ts:106`                                                                                             | `5 Camera: orthographic projection is settable; invalid orthoWidth throws and preserves value`                                    | ORTHO 投影、`orthoHeight`/`orthoWidth` 可设可读                                   | `orthoWidth` 为 -1/NaN/Infinity 时抛 `AIR_E_ORTHO_WIDTH` 且原值保留                                                         | 165 / `camera-ortho` 等                                                              | `cocosair-camera`                                        | PASS             |
| 6   | `UITransform`                               | `src/cocos/2d/framework/ui-transform.ts:55`                                                                                          | `6 UITransform: content size and anchor drive node UI size; priority on RenderRoot2D is refused`                                  | `setContentSize`/`setAnchorPoint` 生效并发出 `SIZE_CHANGED`                       | RenderRoot2D（Canvas）节点上设 `priority` 被警告拒绝且值不变                                                                | 13 / `ui-layout` 等                                                                  | `cocosair-ui-2d`                                         | PASS             |
| 7   | `Sprite` + `SpriteFrame`                    | `src/cocos/2d/components/sprite.ts:171`；`src/cocos/2d/assets/sprite-frame.ts:251`                                                   | `7 Sprite+SpriteFrame: frame rect/originalSize apply to sprite; atlas-less switch and null texture are refused`                   | RAW 模式下帧 `originalSize` 驱动 UITransform 尺寸                                 | 无 atlas 按名切换警告且保留当前帧；`frame.texture=null` 警告拒绝；rect 越界 `checkRect` 返回 `false`                        | Sprite 5 / SpriteFrame 7，`ui-components`、`ui-asset-loading`                        | `cocosair-ui-2d`、`cocosair-assets`（atlas）             | PASS             |
| 8   | `Label`                                     | `src/cocos/2d/components/label.ts:180`                                                                                               | `8 Label: string and fontSize are live state; null string is guarded to empty`                                                    | 多行 `string`、`fontSize`、`enableWrapText` 为活状态                              | 负例为守卫归一化：`string=null` 被归一为 `''`，不产生非字符串状态（非抛错）                                                 | 13 / `ui-components` 等                                                              | `cocosair-ui-2d`                                         | PASS             |
| 9   | `Button`                                    | `src/cocos/ui/button.ts:177`                                                                                                         | `9 Button: pressed touch end emits CLICK; interactable=false blocks the click`                                                    | 按下+抬起发出 `Button.EventType.CLICK` 且参数为该 Button                          | `interactable=false` 后同样触摸序列不再触发 CLICK                                                                           | 2 / `ui-components`、`ui-asset-loading`                                              | `cocosair-ui-2d`                                         | PASS（见备注 1） |
| 10  | `Texture2D` + `ImageAsset`                  | `src/cocos/asset/assets/texture-2d.ts:85`；`src/cocos/asset/assets/image-asset.ts:182`                                               | `10 Texture2D+ImageAsset: procedural image binds size/format; clearing image resets to empty`                                     | 程序化 RGBA8888 图像绑定后纹理尺寸/图像引用正确（农场离线 Canvas 图路径）         | `texture.image=null` 后回到空状态（0×0），不保留陈旧尺寸                                                                    | Texture2D 21 / ImageAsset 11，`ui-asset-loading` 等                                  | `cocosair-assets`                                        | PASS             |
| 11  | `MeshRenderer` + `Material` + `EffectAsset` | `src/cocos/3d/framework/mesh-renderer.ts:313`；`src/cocos/asset/assets/material.ts:87`；`src/cocos/asset/assets/effect-asset.ts:223` | `11 MeshRenderer+Material+EffectAsset: builtin effect material binds to renderer; unknown effect/property do not fabricate state` | `builtin-unlit` 材质初始化出 pass 并绑定到 MeshRenderer（mesh + shared material） | 未知 uniform 读回 `null`、未知 effect 名 `EffectAsset.get` 返回 `null` 不伪造；MeshRenderer 在 Canvas 下警告（PR #41 行为） | MeshRenderer 140 / Material 117 / EffectAsset 16，`afterlight`、`shader-dissolve` 等 | `cocosair-materials-effects`、`cocosair-primitives-mesh` | PASS             |
| 12  | `game`（frameRate）                         | `src/cocos/game/game.ts:1258`（`frameRate` setter 在 `:433`）                                                                        | `12 game.frameRate: setting rate updates frameTime; non-numeric rate falls back to 60`                                            | 设 30/12 后 `frameRate` 与 `frameTime=1000/rate` 同步（农场帧率分档依赖）         | 负例为守卫回退：非数字字符串回退 60，不毒化为 NaN（非抛错）；用例结束恢复原值                                               | 2 / `scene-runtime-ops`、`webview-basic`                                             | `cocosair-performance`、`cocosair-application`           | PASS             |

## 备注与未覆盖项

1. **Button 源码入口缺口（观察项，非本次修复）**：构建产物
   `build/cocosair.module.js` 导出表含 `Button`，农场从产物导入无碍；但源码
   入口 `src/index.ts` 未 re-export `src/exports/ui`，jest 下
   `import { Button } from '../../src'` 为 `undefined`。契约测试按既有
   `upstream-ui-font.test.ts` 先例深路径导入 `src/cocos/ui/button`，行为本身
   PASS。是否补齐 `src/index.ts` 导出面一致性，留待单独决策，本次未改。
2. **verify:api-coverage --check 为既存 FAIL**：本次运行结果 core/important/
   advanced verified 均为 0、5 例证据陈旧、checked-in 报告与当前清单不一致。
   本次改动未触 examples / inventory / evidence / build，该 FAIL 非本次引入；
   浏览器 verified 证据不在本契约批次范围内，状态记 NOT_RUN（未重采）。
3. **test inventory 未更新（NOT_RUN）**：`docs/test-inventory.json` 为生成清单，
   新增套件需全量 jest 绿跑后以 `verify:test-inventory -- --update` 重写；
   本次只跑新增套件，未运行全量与 inventory 更新。
4. BLOCKED 项：无。12 契约 headless 行为均已实证；真实 GPU 呈现、浏览器
   输入命中与真机帧率不在本文件证明范围内（见上边界）。
