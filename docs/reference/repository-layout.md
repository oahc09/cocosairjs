# 仓库组织与命名

正式代码、教学内容、开发工具、运行证据与实施计划按用途分开维护。目录全貌见 [AGENTS.md](../../AGENTS.md#repository-layout)，工具入口见 [tools/README.md](../../tools/README.md)。

## 文件归属

| 内容                 | 位置                                                            | 维护约定                                                                                                                                              |
| -------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| AIR 自有运行时代码   | `src/air/`                                                      | 按资产、渲染、`ui/`、`input/`、`audio/` 等职责分层；`app.ts`、`bootstrap*.ts`、`app-config.ts`、`index.ts` 留在根目录。                               |
| 上游引擎和平台适配   | `src/cocos/`、`src/pal/`、`src/exports/`                        | 保留上游路径与命名；修改遵守映射登记。                                                                                                                |
| 可运行示例           | `examples/<id>/`                                                | 保留稳定 ID、规格和资源来源。共享教学代码放 `examples/shared/`。                                                                                      |
| 手册及教学示例       | `docs/manual/`、`docs/manual/examples/`                         | 正文与源码同步；已有主题路径保持稳定。                                                                                                                |
| 指南、参考与专题调查 | `docs/guides/`、`docs/reference/`、`docs/notes/`                | 现行操作说明与历史调查结论明确区分。                                                                                                                  |
| 运行证据             | `docs/evidence/`                                                | 由对应运行器维护；不通过手改时间或指纹让旧证据看起来最新。已移出 Git 的历史文件登记在 `docs/evidence/ARCHIVED.json`，可按其中的 `sourceCommit` 取回。 |
| 开发与验证工具       | `tools/<purpose>/`                                              | 构建、分析、生成、验证、调试按实际行为归属。专题验证放 `tools/verify/<topic>/`，共用库与全仓门禁留在 `tools/verify/` 根目录。                         |
| Jest 测试            | `test/unit/`、`test/contract/`、`test/evidence/`、`test/smoke/` | 依次为模块行为、API/GFX 合同、证据工具与验收、编号冒烟。新测试按此归类，目录只放一层。                                                                |
| 测试输入             | `test/fixtures/`、`tools/benchmark/fixtures/`                   | 空文件、异常资产与固定案例编号可能是必要负控。                                                                                                        |
| 计划与记录           | `ai/plans/`、`ai/ledgers/`、`ai/prompts/`                       | 索引按主题组织，状态以文档记录时点解读。                                                                                                              |
| 发布与本地构建资产   | `build/`                                                        | 已跟踪 bundle、声明、decoder 与被忽略的缓存/静态 Gallery 分别维护。                                                                                   |

## 命名规则

- 自有目录和普通文件使用小写 `kebab-case`，优先表达用途。避免用 `tmp`、`new`、`final2` 或实施轮次命名常驻内容。
- 组件类文件沿用 `Rotator.ts`、`Ticker.ts` 等 `PascalCase`；配置文件、第三方资产与上游源码保留既有规范。
- 新示例默认使用 `index.html`、`examples/<id>/src/main.ts`、`example.json`，可选 `src/components/` 和 `assets/`。已有 JS 示例保留其教学语言；迁移入口位置必须检查共享库导入与开发/静态服务行为。
- 示例 ID 是 Gallery、规格和证据的关联键。仅改善拼写不能直接改 ID；确需调整时同步清单、运行器和证据关联。
- API 类型名转为描述性词组，例如新命名优先 `mesh-renderer-*`、`color-timeline-*`；`2d`、`3d`、`gltf`、`webgl2` 等已统一技术词保留。
- 计划文档名不重复项目全名；正文保留完整中文标题。计划和台账使用相同主题名、不同目录。
- 工具按行为命名。只有案例编号、版本化合同或历史证据确需区分时保留编号；编号不能替代用途说明。

文档和报告使用主题名，例如 `notes/audio-notes.md`、`reference/api-stability.md`、`evidence/examples-verified.json` 和 `evidence/recipes-browser.json`。跨浏览器证据集中于 `evidence/browser-matrix/`。移动报告时同步生产脚本、门禁、测试及报告内的资源路径；既有 schema、场景 ID 和合同编号保持其协议含义。运行日志写入被忽略的 `output/`。

## 临时内容与清理

`build/` 顶层保留兼容的 JS/声明入口和可选模块目录。数学构建收据与 Spark 依赖图统一放 `build/metadata/`；它们是 CI/复现输入，不是浏览器运行资源，也不进 npm 运行包。部署按 [最小文件清单](../../build/README.md) 选取，不能把整个 SDK 目录视作必须下载的资源。

本地 `node_modules/`、`output/`、`.playwright-cli/`、构建缓存和 `tools/**/.tmp-*/` 不作为项目源码入库。临时目录由创建工具负责收尾；有复用价值的增量缓存不因体积较大而删除。

常驻探针放 `tools/debug/probes/`，名称表达诊断对象；生成器放 `tools/fixtures/` 或 `tools/examples/`。一次性修补脚本完成使命后移除，以 Git 历史追溯；不再创建重复的旧版正典生成入口。

`src/node_modules/` 是已登记的 vendored 运行库，decoder 中的编码器也用于夹具重建；这类资产与普通依赖缓存分别处理。许可原文、冻结参考、故意损坏的测试资产及 `.gitkeep` 不按文件大小或表面重复自动删除。

移动文件后同步相对导入、npm scripts、文档与索引，并按影响范围验证。目录整理不等于重新采证或发布验收。

## 冻结技能包中的源码路径

技能包的 42 份参考文档属于按原始字节核验的语料。目录重构不改写这些历史输入；遇到旧源码或测试路径，用下表定位现在的文件。链接指向源码仓库，不要求 npm 安装包包含测试或工具。此表不代表对当前技能包重新执行了阅读测评。

| 技能文档中的原路径                                      | 现在的位置                                                                                                                                                    |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/air/action-input.ts`                               | [`src/air/input/action-input.ts`](https://github.com/oahc09/cocosairjs/blob/main/src/air/input/action-input.ts)                                               |
| `src/air/action-state.ts`                               | [`src/air/input/action-state.ts`](https://github.com/oahc09/cocosairjs/blob/main/src/air/input/action-state.ts)                                               |
| `src/air/audio-service.ts`                              | [`src/air/audio/audio-service.ts`](https://github.com/oahc09/cocosairjs/blob/main/src/air/audio/audio-service.ts)                                             |
| `src/air/dom-overlay.ts`                                | [`src/air/ui/dom-overlay.ts`](https://github.com/oahc09/cocosairjs/blob/main/src/air/ui/dom-overlay.ts)                                                       |
| `src/air/graphics-commands.ts`                          | [`src/air/ui/graphics-commands.ts`](https://github.com/oahc09/cocosairjs/blob/main/src/air/ui/graphics-commands.ts)                                           |
| `src/air/graphics-raster.ts`                            | [`src/air/ui/graphics-raster.ts`](https://github.com/oahc09/cocosairjs/blob/main/src/air/ui/graphics-raster.ts)                                               |
| `src/air/texture-sprite.ts`                             | [`src/air/ui/texture-sprite.ts`](https://github.com/oahc09/cocosairjs/blob/main/src/air/ui/texture-sprite.ts)                                                 |
| `src/air/ui-blend.ts`                                   | [`src/air/ui/ui-blend.ts`](https://github.com/oahc09/cocosairjs/blob/main/src/air/ui/ui-blend.ts)                                                             |
| `src/air/ui-kit.ts`                                     | [`src/air/ui/ui-kit.ts`](https://github.com/oahc09/cocosairjs/blob/main/src/air/ui/ui-kit.ts)                                                                 |
| `src/air/ui-mesh.ts`                                    | [`src/air/ui/ui-mesh.ts`](https://github.com/oahc09/cocosairjs/blob/main/src/air/ui/ui-mesh.ts)                                                               |
| `test/smoke/competitive-early-effect.test.ts`           | [`test/unit/competitive-early-effect.test.ts`](https://github.com/oahc09/cocosairjs/blob/main/test/unit/competitive-early-effect.test.ts)                     |
| `test/smoke/dynamic-mesh-renderer-sync.test.ts`         | [`test/unit/dynamic-mesh-renderer-sync.test.ts`](https://github.com/oahc09/cocosairjs/blob/main/test/unit/dynamic-mesh-renderer-sync.test.ts)                 |
| `test/smoke/effect-json-contract.test.ts`               | [`test/contract/effect-json-contract.test.ts`](https://github.com/oahc09/cocosairjs/blob/main/test/contract/effect-json-contract.test.ts)                     |
| `test/smoke/port-gap-asset-bank-races.test.ts`          | [`test/unit/port-gap-asset-bank-races.test.ts`](https://github.com/oahc09/cocosairjs/blob/main/test/unit/port-gap-asset-bank-races.test.ts)                   |
| `test/smoke/port-gap-asset-bank.test.ts`                | [`test/unit/port-gap-asset-bank.test.ts`](https://github.com/oahc09/cocosairjs/blob/main/test/unit/port-gap-asset-bank.test.ts)                               |
| `test/smoke/port-gap-atlas.test.ts`                     | [`test/unit/port-gap-atlas.test.ts`](https://github.com/oahc09/cocosairjs/blob/main/test/unit/port-gap-atlas.test.ts)                                         |
| `test/smoke/port-gap-audio-service.test.ts`             | [`test/unit/port-gap-audio-service.test.ts`](https://github.com/oahc09/cocosairjs/blob/main/test/unit/port-gap-audio-service.test.ts)                         |
| `test/smoke/port-gap-bmfont.test.ts`                    | [`test/unit/port-gap-bmfont.test.ts`](https://github.com/oahc09/cocosairjs/blob/main/test/unit/port-gap-bmfont.test.ts)                                       |
| `test/smoke/port-gap-bootstrap-singleton.test.ts`       | [`test/unit/port-gap-bootstrap-singleton.test.ts`](https://github.com/oahc09/cocosairjs/blob/main/test/unit/port-gap-bootstrap-singleton.test.ts)             |
| `test/smoke/port-gap-initial-session-ownership.test.ts` | [`test/unit/port-gap-initial-session-ownership.test.ts`](https://github.com/oahc09/cocosairjs/blob/main/test/unit/port-gap-initial-session-ownership.test.ts) |
| `test/smoke/port-gap-primitive-descriptor.test.ts`      | [`test/unit/port-gap-primitive-descriptor.test.ts`](https://github.com/oahc09/cocosairjs/blob/main/test/unit/port-gap-primitive-descriptor.test.ts)           |
| `test/smoke/port-gap-scene-release.test.ts`             | [`test/unit/port-gap-scene-release.test.ts`](https://github.com/oahc09/cocosairjs/blob/main/test/unit/port-gap-scene-release.test.ts)                         |
| `test/smoke/port-gap-session-scope.test.ts`             | [`test/unit/port-gap-session-scope.test.ts`](https://github.com/oahc09/cocosairjs/blob/main/test/unit/port-gap-session-scope.test.ts)                         |
| `test/smoke/render-dx-color-contract.test.ts`           | [`test/contract/render-dx-color-contract.test.ts`](https://github.com/oahc09/cocosairjs/blob/main/test/contract/render-dx-color-contract.test.ts)             |
| `test/smoke/shader-driver-diagnostics.test.ts`          | [`test/unit/shader-driver-diagnostics.test.ts`](https://github.com/oahc09/cocosairjs/blob/main/test/unit/shader-driver-diagnostics.test.ts)                   |
| `tools/verify/air-atlas-browser-review.cjs`             | [`tools/verify/air/air-atlas-browser-review.cjs`](https://github.com/oahc09/cocosairjs/blob/main/tools/verify/air/air-atlas-browser-review.cjs)               |
| `tools/verify/air-bmfont-browser.cjs`                   | [`tools/verify/air/air-bmfont-browser.cjs`](https://github.com/oahc09/cocosairjs/blob/main/tools/verify/air/air-bmfont-browser.cjs)                           |
| `tools/verify/air-bootstrap-browser.cjs`                | [`tools/verify/air/air-bootstrap-browser.cjs`](https://github.com/oahc09/cocosairjs/blob/main/tools/verify/air/air-bootstrap-browser.cjs)                     |
| `tools/verify/air-skinning-capacity-browser.cjs`        | [`tools/verify/air/air-skinning-capacity-browser.cjs`](https://github.com/oahc09/cocosairjs/blob/main/tools/verify/air/air-skinning-capacity-browser.cjs)     |
| `tools/verify/interactive-performance.cjs`              | [`tools/verify/interactive/interactive-performance.cjs`](https://github.com/oahc09/cocosairjs/blob/main/tools/verify/interactive/interactive-performance.cjs) |
| `tools/verify/serve-gltf.cjs`                           | [`tools/verify/gltf/serve-gltf.cjs`](https://github.com/oahc09/cocosairjs/blob/main/tools/verify/gltf/serve-gltf.cjs)                                         |
