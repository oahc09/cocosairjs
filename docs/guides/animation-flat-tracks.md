# 扁平动画轨道（D10-03）

`AirFlatTrack` 是导入后编译的不可变 SoA 动画轨道快照，opt-in，不替换原生
`RealCurve`/`QuatTrack`：原生曲线继续承担编辑可变性、序列化与 easing 语义，
扁平轨道只负责大批量播放时的存储与无分配采样。

## 审计结论（2026-12-12）

- 原生 `KeyframeCurve`：时间 `number[]`，值每关键帧一个对象
  （`RealKeyframeValue` 含 value/左右切线/权重/flags；`QuatTrack` 每帧一个
  `Quat`）。glTF 导入逐分量逐帧建对象（`realKeys`）。对象膨胀真实存在。
- 采样本身已较克制（`evaluate` 无分配、二分查找），主要收益在存储与
  顺序播放的游标提示，不在单次采样算法。

## 用法

```ts
import { AirFlatTrack, AirFlatTrackCursor, compileAirFlatRealTrack } from 'cocosair.js';

// 从原生曲线编译（编辑后 generation 递增重新编译，旧快照 isStale 判定）
const track = compileAirFlatRealTrack(realCurve, generation);

// 或直接从 glTF 风格数组构建（components=3 向量 / 4 四元数）
const quatTrack = new AirFlatTrack({
    times,
    values,
    components: 4,
    interpolation: 'cubic',
    inTangents,
    outTangents,
});

// 每实例一个游标，共享轨道数据；采样写入复用的 out 数组，零分配
const cursor = new AirFlatTrackCursor(quatTrack, events);
cursor.advance(dt, true, (payload) => onEvent(payload));
cursor.sampleQuat(pose);
```

语义：STEP 取段首；LINEAR 分量插值；CUBIC 为 glTF CUBICSPLINE 分量
Hermite（切线乘 dt），四元数 cubic 后归一化；四元数 linear 为最短弧
slerp。重复时间戳精确命中时最后一帧胜出。范围外 clamp，循环/倒放与
事件跨越顺序由游标处理。事件载荷保留对象语义，只扁平化时间表。

倒放时，一个连续区间的边界只触发一次。例如，`2 → 1 → 0` 中时间 1 的
事件属于第一步；如果第一步没传 `onEvent`，第二步才传也不会补发。回调
观察的是本次推进，不是可以稍后读取的事件队列。

直接给 `cursor.time` 赋值不触发事件；即使先写 1.5 再写回 1，只要中间
没有推进，继续从 1 倒放时就不会再次派发刚到达的边界。若下次倒放从
另一个数值起步，则包含那个起点的事件。需要以相同时间重新开播并再次
派发起点事件时，新建游标即可，轨道与事件表可以复用。

## 实测（headless/jsdom，非真机）

`test/smoke/animation-flat-track.test.ts`（R08–R10）：

- 与原生 `RealCurve.evaluate` 对照（linear/step/cubic 混合，501 点）：
  最大误差 2.3e-7（门槛 1e-5）；四元数角度误差 ≤0.01°。
- 20,000 关键帧 retained heap（heapUsed+arrayBuffers，gc 强制）：
  原生约 2.39 MB，扁平约 0.17–0.26 MB，**降低约 89–93%**，远超采用
  门槛 20%。SoA 数据本身 180,000 B（9 B/帧：时间 4 + 值 4 + 模式 1）。
- 顺序采样 20,000 点/轮交错对照：中位数扁平 4.93 ms vs 原生 5.41 ms
  （约快 9%）；共享 CPU 上 p95 双向漂移大，只报告不作门禁。
- 100 角色共享一轨 × 600 帧：约 1.2–1.7 µs/次（advance+sample）。

## 采用结论

采用为 opt-in 播放层（已导出），**不**迁移默认管线：glTF 导入与
AnimationClip 仍走原生轨道，待有真实大批量角色场景与真机帧数据后，
再评估在导入期直接编译扁平轨道并保留原生曲线作编辑源。迁移路径：
导入时双写（原生曲线 + 扁平快照，generation 绑定），播放优先扁平，
编辑回落原生并重编译。
