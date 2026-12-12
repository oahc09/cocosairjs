# D10 能力边界（已支持 / 实验 / 不支持）

D10 上游更新（2026-12-10 计划）落地后的能力边界，证据与分类见
`ai/ledgers/upstream-d10-final.md`。headless/CPU 证据只证明声明与
逻辑被 honoured，不证明真机带宽、功耗或 GPU 帧时间。

## 已支持（已合入 main，有回归测试）

- **附件生命周期（D10-01，PR #43）**：WebGL2 离屏 FBO 上声明
  `StoreOp.DISCARD` 的颜色/深度/模板附件在 pass 结束（resolve 后）
  经 `invalidateFramebuffer` 丢弃；WebGPU 映射 discard。默认
  CLEAR+STORE 保守，未声明路径结果不变。
- **动态 Buffer 局部更新（D10-02，PR #44）**：`Buffer.update` 可选
  目标字节偏移（默认 0，原语义不变）；`AirBufferUpdateBatch` 显式
  queue/flush 合并相邻/重叠区间，稀疏区间仅在完整 CPU shadow 与
  字节阈值内桥接，未改字节不被覆盖。
- **CPU 拾取坐标合同（D10-07，PR #43）**：CSS/Canvas→framebuffer→
  viewport 转换在 DPR 1/2/3、非全屏 viewport 下 Y 只翻转一次。
- **小屏 Pixel Snap（D10-08，PR #43）**：364×384 分数坐标吸附
  ≤0.5px、letterbox/嵌套命中、运动无业务坐标累积漂移；原默认不变。
- **帧推进与生命周期（D10-09，PR #43）**：嵌套 `step()` 明确拒绝，
  销毁后零回调，宿主原有监听保留，场景/会话循环计数回基线。
- **API 错误诊断（D10-10，PR #43）**：启动与配置错误带稳定错误码
  （如 `AIR_E_CANVAS`、`AIR_E_PHYSICS_BACKEND`）；首批 12 个农场面
  API 契约各有正/负行为断言。

## 实验（原型/分支，未合入或未默认启用）

- **Spark Mip-Splatting 策略层（D10-05，PR #45）**：typed
  `resolveSparkMipSplatting`、DPR² 换算与 CPU 参考数学；上游
  Spark 2.3.1 shader 本已含等价低通，默认视觉不变。真实 GPU
  排序/遮挡未验。
- **动画扁平轨道（D10-03，PR #45）**：SoA 平坦存储与无分配采样
  对照原型，与原生 RealCurve 误差在冻结容差内；编辑 API 与
  glTF CUBICSPLINE 语义不变，是否全面替换以 PR 审阅为准。
- **SSGI 原型（D10-04）**：CPU 参考原型（prepass 描述、单/多反弹、
  历史重投影、法线编码 A/B），未接默认管线、未导出正式公共 API、
  GLSL 未编译；不得包装为完整 GI。
- **流式 chunk reader（D10-06）**：独立有界 reader 原型，仓库无
  ZIP/archive 真实入口；Spark/glTF 加载合同未迁移，未导出正式 API。
- **WebGPU 后端**：显式选择才启用，验收限制见 `docs/guides/webgpu.md`，
  不等同默认 WebGL2 的支持面。

## 不支持（明确拒绝或无公开能力）

- **GPU picking**：无 id-buffer 读回公开 API；`readColor` 为整块
  颜色读回，不冒充 picking。
- **Spark Reverse-Z**：无 Reverse-Z 投影/清深度/比较链，请求时
  明确报错；splat 固定 depthTest=true、depthWrite=false、径向排序。
- **未知 Spark 训练 metadata 自动猜测**：`trainingMode: 'unknown'`
  为默认，不推断抗混叠训练标记。
- **无依赖证明的附件 discard**：仍需读取的颜色/深度/模板、默认
  FBO 不丢弃；不为带宽数字牺牲正确性。
- **同 document 多 App**：单 runtime 合同；多实例用独立 iframe/root。
- **真机性能声明**：移动 TBDR 带宽、功耗、背屏实测均无物理设备
  证据（BLOCKED），headless 数字不得引用为真机结论。
