# 流式资产 chunk reader（D10-06）

`AirChunkReader`（`src/air/assets/chunk-reader.ts`）是有界、拉取式（pull-based）的
分块读取器：跨块读 header/文件体、跳过区间、增量消费大流，而不把整个 payload
累积进内存。它不定义任何资源包格式、不引入新依赖，当前也**未**从
`src/air/index.ts` 导出、未接入 glTF/Spark 加载路径；接入与导出待统一候选集成时决定。

## 适用性审计结论（2026-12-12）

审计范围：`src/air/`（Spark 单列）、`src/cocos/asset/`、依赖清单；关键词
`archive/zip/unzip/jszip/fflate/pack-manager/asset-bundle`、`fetch/arrayBuffer/
getReader/ReadableStream`、`concat/chunks.push/parts.push`。

| 候选入口            | 结论                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ZIP/archive 资源包  | **不存在**。无 ZIP 解析代码、无 jszip/fflate 等依赖；`src/cocos/native-binding/index.ts` 的 `ZipUtils`/下载任务只是 JSB/native 类型声明，Web 运行时不包含。                                                                                                                                                                                                                                                                                                                          |
| Creator PackManager | 上游抽取代码中存在（`src/cocos/asset/asset-manager/pack-manager.ts`，`.json`/`.bin` 拆包），但只在 Creator bundle config 给出 `item.info.packs` 时触发；AIR code-first 路径不注册 bundle config、默认 `resources` bundle 为空、`PackManager` 也不是公开导出。因此它**不是 AIR 的真实入口**，本轮不改上游字节跟踪文件。注意其 `.bin` 拆包（`bin-package-unpack.ts`）返回整包 `ArrayBuffer` 的视图，单个小文件会保留整包 backing——若未来启用 Creator bundle 路径，这是已知的保留问题。 |
| Spark `FileLoader`  | **真实的流式累积问题**：`src/air/spark/spark-api-adapter.ts` 在带 `onProgress` 时 `parts.push(value)` 累积全部 chunk 后再拷贝成一整块，峰值约 2× 文件大小，且无尺寸上限、无 AbortSignal。本轮文件域不含该文件，未修复；它是本 reader 的首要迁移对象（见下「未做」）。                                                                                                                                                                                                                |
| glTF 加载           | 整块 `response.arrayBuffer()`（`src/air/assets/gltf/request-policy.ts`、`loader.ts` 的 downloader 注册、`context.ts` 的外部 buffer 请求），无流式累积、也无尺寸上限。解析器需要随机访问，整块持有是当前合同而非累积 bug；加尺寸上限或改流式会改变加载合同，需单独决策。                                                                                                                                                                                                              |
| 引擎 downloader     | XHR `arraybuffer` 整文件下载（`src/cocos/asset/asset-manager/downloader.ts`），无分块累积。                                                                                                                                                                                                                                                                                                                                                                                          |
| 其他 `src/air/`     | 无 `concat`/chunk 累积模式（Spark 除外）。                                                                                                                                                                                                                                                                                                                                                                                                                                           |

结论与计划 D10-06 的条件分支一致：项目没有 archive/ZIP/资源包流式入口，
故交付独立可复用 reader 原型 + 本审计，不强行引入资源包格式或新依赖。

## 用法

```ts
import { AirChunkReader } from '../../src/air/assets/chunk-reader'; // 集成导出前为内部路径

const response = await fetch(url, { signal });
const reader = AirChunkReader.fromReadableStream(response.body, {
    signal,
    maxTotalBytes: declaredSize, // 已知声明尺寸时务必传入
});
try {
    const header = await reader.readExact(16); // 跨块精确读，截断抛 TRUNCATED 且不发布半成品
    const bodyLength = new DataView(header.buffer, header.byteOffset).getUint32(8, true);
    let remaining = bodyLength;
    while (remaining > 0) {
        const bytes = await reader.readBytes(Math.min(remaining, 64 * 1024)); // 短读，增量消费
        if (bytes.byteLength === 0) throw new Error('truncated body');
        hash.update(bytes); // 或写入解码器/文件，不累积
        remaining -= bytes.byteLength;
    }
    await reader.skip(paddingLength); // 不分配地跳过
} finally {
    await reader.close(); // 释放队列并 cancel/return 源；幂等
}
```

源也可以是 async generator、同步 `Iterable<Uint8Array>` 或结构化
`{ next(), return?() }` 迭代器；普通 async-iterable 对象运行时亦接受
（仓库 lib 早于 `es2018.asynciterable`，无静态类型名）。

## 语义与所有权

- **拉取式背压**：无后台 pump，源只在读/跳需要字节时被拉取，生产者无法跑在
  消费者前面。内部为有界 chunk queue + head index（不用 `shift()`），消费完的
  chunk 立即释放引用。正常拉取流下峰值队列为单个入站 chunk。
- **`readExact(n)`**：精确读 n 字节，可跨块；EOF 不足时抛 `TRUNCATED`，
  已拷贝的部分不发布。**`readBytes(n)`**：短读，至多 n 字节、可能在块边界
  返回更少，仅 EOF 返回空数组。**`skip(n)`**：精确跳过，不为被跳字节分配；
  不足抛 `TRUNCATED`。并发调用按调用顺序串行化，不会交错字节区间。
- **零复制规则**：仅当结果恰为一个完整 chunk 且其 backing `ArrayBuffer`
  与 chunk 等大时零复制返回；其余情况（部分块、跨块、视图 chunk）返回
  精确尺寸的拷贝。恒有 `result.buffer.byteLength === result.byteLength`，
  返回值永不保留多余 backing。
- **上限**（构造选项，超限抛 `LIMIT_EXCEEDED` 并终止 reader、释放队列、
  取消源）：`maxQueuedBytes`（默认 1 MiB）、`maxQueuedChunks`（默认 1024）、
  `maxChunkBytes`（默认 1 MiB，不得大于队列上限）、`maxReadBytes`
  （默认 16 MiB，界定单次结果分配）；`maxTotalBytes` / `maxChunks` 默认不限，
  调用方应按声明尺寸/格式边界传入。
- **取消竞速不累积**：每次拉取新建 interrupt promise 与源竞速；若与一个
  长寿命 promise 竞速，每块都会在其上累积 reaction 并保留该块至 reader
  生命周期结束（实测 retained heap 约等于 payload 大小），故明确禁止。
- **取消/失败**：`AbortSignal` 或 `close()` 立即释放队列、return/cancel 源，
  挂起的读分别以 `ABORTED`/`CLOSED` 拒绝；源挂起不能挂住消费者，迟到结算
  被内部观察，不产生 unhandled rejection。源抛错包装为 `SOURCE_FAILED`
  （`cause` 保留原错误）。终止后后续读抛同一终止错误，不静默恢复；
  已成功返回的字节无法撤回，**重试 = 新建 reader/源**。
- **错误类型**：`AirChunkReaderError`，`code` 为 `TRUNCATED | ABORTED |
CLOSED | SOURCE_FAILED | LIMIT_EXCEEDED | INVALID_ARGUMENT`。
  参数非法（如负数、超 `maxReadBytes`）抛 `INVALID_ARGUMENT` 且不终止 reader。
- **统计**：`reader.stats` 给出 `state`、当前/峰值队列字节、累计接收/消费
  字节与 chunk 数，可用于加载回执与内存断言。不提供 `readAll`——那正是要
  避免的累积模式。

## 实测（headless/jsdom，非真机）

`test/smoke/chunk-reader.test.ts`（R18–R20）：合成流由确定性 LCG 在主机
进程内生成、不落盘，增量 FNV-1a 哈希校验；小流是大流的精确前缀，期望哈希
一遍算出。

- R18：20/40/80 MiB × 1/16/64 KiB 分块共 9 组，哈希 100% 一致；
  峰值队列字节恒等于单个入站 chunk（1/16/64 KiB），与总尺寸无关，
  20→80 MiB 峰值倍增比 1.000（计划门槛：2× 输入峰值增量 ≤2.5×）。
  retained heap（`heapUsed + arrayBuffers`，`--expose-gc` 强制回收后量测）：
  80 MiB 三组 heapDelta 分别为 402,904 B / −34,160 B / −19,240 B，
  即保留量与 payload 无关（个别组别出现过 13.4 MB 的量测噪声尖峰，
  为 jest 进程内其他保留而非 reader 队列，队列峰值始终 ≤64 KiB 可证）。
  无 gc 时该差值是未回收垃圾而非保留量，测试只报告不设门，
  硬界始终是峰值队列字节。
- R19：跨块 header（1/5/3 字节切分）+ 文件体、skip、空文件
  （`readBytes` 空 / `readExact(0)` / `skip(0)` 正常，`readExact(1)` 截断）、
  零复制所有权（整块同 buffer、部分读与视图 chunk 必拷贝）、并发串行化、
  队列/总量/单读上限。
- R20：截断不发布半成品、源失败包装与释放、挂起拉取中 abort/close、
  预取消、读间取消、ReadableStream 适配的 cancel+releaseLock、
  失败后新 reader 重试成功、全程无 unhandled rejection。

## 未做 / BLOCKED

- Spark `FileLoader` 的累积问题未修复（不在本轮文件域）：迁移时以
  `fromReadableStream` 替换 `parts.push` 累积，并给其 responseType 分支
  决定整块合同与尺寸上限。
- glTF 整块加载未加尺寸上限、未改流式（合同决策，见审计表）。
- 未从 `src/air/index.ts` 导出，未改版本号；公开 API 形状待集成时确认。
- 无真实浏览器/fetch 与真机验证：ReadableStream 适配以结构化 fake 覆盖，
  浏览器 `response.body` 的 chunk 尺寸与取消时序未实测。
