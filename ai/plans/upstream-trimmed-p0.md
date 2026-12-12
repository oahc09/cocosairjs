# 上游更新精简版 P0 计划（2026-12-10）

来源：`CocosAirJS-Upstream-Update-Plan-2026-12-10.md`（12 工作包全景）经评估后裁剪。
原计划的问题是优先级失效（10/12 为 P0）、上游驱动而非产品驱动、硬件门禁无降级路径。
本轮只执行与真实使用（电子农场经营，364×384 背屏）直接相关的四块，其余明确不做。

## 基线

| 项 | 值 |
| --- | --- |
| main 基线 | `6f03346bcf795b6aaf691247dd4992b2e373efab`（2026-12-06） |
| 前置分支 | `fix/agent-pain-points-20261210`（PR #41，未合入；本轮 stacked 于其上） |
| 本轮分支 | `feat/trimmed-p0-20261210`，PR base 为前置分支，#41 合入后 retarget main |
| 环境 | Linux x86_64、Node v24.22.1、npm 10.9.4；jest + jsdom + HEADLESS（renderMode 3） |
| 真实 GPU | 不可得。移动 TBDR 带宽、真机 DPR、真实 GPU picking 均为 BLOCKED，不以软件/headless 证据冒充 |
| 版本 | package.json 1.0.0 不变；不部署、不 merge |

## 范围（只做这些）

1. **D10-00 基线审计**：能力差异表 + task→test→evidence 映射（本文件与对应台账）。
2. **D10-01 附件生命周期**：审计 GFX Load/Store 与 WebGL2 `invalidateFramebuffer`；
   缺口真实才最小落地，保守 Store、无依赖证明不 discard。
3. **D10-07/08/09 回归补测**：Picking 坐标、364×384 Pixel Snap 与命中、
   帧重入/宿主事件/挂载销毁。先测现状，复现明确 bug 才最小修复。
4. **D10-10 首批 12 个 API 契约**：从农场实际导入面选，每契约一正一负行为断言，
   复用现有 examples/coverage/skills 结构，不造新 API 名、不删 Skill 约束。

## 明确不做

D10-03 动画扁平化、D10-04 SSGI、D10-05 Spark Mip-Splatting、D10-06 流式资产原型；
双引擎 Benchmark；改版本号；部署；merge 任何 PR。研究项后续三选一（05 > 03 > 04）另行批准。

## 验收口径

- typecheck 通过；新增与相关既有测试通过；相关 verify 脚本如实报告（含既存失败，不凑 PASS）。
- headless/软件证据如实标注；BLOCKED 项逐项列明，不降级冒充通过。
- 默认行为变化必须有复现证据；上游抽取代码改动同步 `docs/upstream-file-map.json` 与 `docs/UPSTREAM.md`。
