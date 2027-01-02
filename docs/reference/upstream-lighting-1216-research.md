# 2026-12-16 上游光照与时域超分研发边界（D12-02 / D12-03）

本工作是独立研究入口；不修改默认管线、公开 SDK、物理 GPU 调度或已存在的 TAA/FSR/SSGI。

## 主线核查

基线 `f6f4d7d864100cd658a13520b0fc89245f8257f2`：

- D10-04 已有 SSGI CPU/GLSL 原型；PR #66 修复了八面体法线编码不能直接线性混合的问题（单 level-0 texel 读取）。无默认管线接入。
- 原生 `TAAPass` 已有逐相机历史、A/B 交替 persistent 目标、jitter 和断帧/尺寸等状态重置；不重复实现生产 history swap。`FSRPass` 为独立低分输入到目标分辨率的空间上采样，不等于 TAAU；原生 TAA 的历史尺寸仍与 pass viewport 同尺寸。
- U08-C 已有 `upstream-probe-sh-reference.js` 的独立数学与 Cocos 28 floats/7 vec4 存储转换；未提供场景 voxelization 和运行时 probe bake producer。本参考复用该 SH 实现，不重复基函数或另造 ABI。

## 可复跑入口

```sh
node --test tools/verify/upstream/upstream-lighting-1216.test.cjs
```

D12-02：单位体素、x-major occupancy、每个不透明体素的调用方提供线性 RGB 入射辐射，空射线采常量天空。DDA 在交叉面、轴平行、负向边界和角点有明确规则；以确定性球面方向采样 128 条射线，累计 canonical L2 SH，并复用 U08-C 生成 7 vec4 的 Cocos 布局。每轮按射线预算渐进计算，完成前拒绝输出，保存输入副本；路径验证环境光、遮挡和分片一致。不是 GPU DDA，不包含三角网格 voxelization、真实光源/材质辐射求解、间接多反弹、探针空间插值、GPU 纹理上传及实际 PBR 消费端。

D12-03：独立 full-resolution RGB/depth history 两套固定目标，借用只读、不持有跨帧修改；输入当前到历史的 UV 位移、相位和可比较线性深度，边界拒绝、相机切换/尺寸变化自动重置、逐像素遮挡拒绝、Lanczos2 受深度相容邻域限制重建、历史颜色夹紧、覆盖率加权。测试 50/67/100% 小尺寸并验证恒色、边界光色和固定数组交替。并非完整 TAAU GPU shader、原生移动相机 motion 重投影或实际生产 UI 合成，未测性能、画质对比或物理 GPU。

下一阶段真实 GPU 接入：先做与参考同样的 bounded voxel/SH compute 上传与数值回读，再做实际场景输入和探针采样；TAAU 需要独立 scene input/output extent、真实速度/历史深度、opaque/transparent/UI 边界和 pass graph 生命周期桥接，按三档渲染比例检查实际画质和 GPU 时间。禁止用 CPU 测试替代这些证据。
