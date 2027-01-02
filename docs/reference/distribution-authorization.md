# 分发授权与依赖安全状态

更新日期：2027-01-02。
仓库整体结论为 **RISK-ACCEPTED**：owner 决定旧 PAL 历史不再阻塞分发。这是风险决定，不是第三方授权。Spark 单独范围见下文。

## PAL 历史

当前运行时采用冻结 MIT PAL 来源，但不能据此推断旧 `@cocos/engine-pal` 字节的历史分发授权。
`docs/license-decisions.json` 的 `historyAuthorization` 保存了一处实际历史提交、路径和 SHA-256，作为调查入口；没有声称穷尽历史大文件、二进制、标签或其他引用。

闭环需要将旧代码及包含它的历史产物对应到可核验的适用许可或书面授权。当前没有这些授权证据；2027-01-02 起按 owner 风险接受放行，门禁保留 `RISK-ACCEPTED` 提示。仓库可见性、历史重写、对外联系和已下载副本的处置需要单独决定，本轮没有执行。

## Spark WASM

原始 WASM、glue、内嵌生成源码、source map 和已跟踪的变体 bundle 都属于公开仓库分发核验范围。默认 npm SDK 不包含 Spark，不能解除这些范围的授权阻塞。

2026-11-01 的历史核验复用了原 Spark 移植项目中的许可材料，并逐文件核对原有清单的字节长度和 SHA-256：

- [材料绑定清单](../licenses/spark-materials.json)：257 个文件，与本仓 WASM 和 Cargo.lock 哈希绑定。
- [候选依赖](../licenses/wasm-crates.json)：84 个闭包节点，包括 2 个本地包和 82 个 registry crate；逐项核对 registry archive checksum 与本仓锁表一致。
- [许可原文索引](../licenses/WASM-CRATE-LICENSE-LIST-ZH.md)、[feature/cfg 静态分类](../licenses/wasm-feature-classification.json)及 Rust 标准库的完整 `COPYRIGHT-library.html` 随材料保留。

2026-11-01 未重新下载 crate 原包、运行 Rust 构建或声称独立重现原构建。上述材料保守覆盖候选依赖，包括部分主机构建和未激活节点；它不是最终链接后的二进制 SBOM。Rust 标准库材料与编译器全树元数据须区分，不能把元数据中的全部组件误称为 WASM 运行时依赖。

2026-12-24 复核了与确切 WASM/glue 绑定的上游实际构建日志、Cargo.lock、工具链、feature/cfg、72 个实际 registry crate 和 141 份原文。74 个编译节点（60 个 WASM 候选、14 个纯主机候选）与保守覆盖 84 节点分别登记；不是最终链接 SBOM。详见 [实际构建逐包台账](../licenses/spark-actual-build/actual-build.json) 和 [许可评审](../licenses/spark-actual-build/REVIEW.md)。

仅此冻结字节的公开许可评审登记 accepted，原门禁保留并增加完整材料校验；独立模块及含 Spark 的 Gallery 必须随发 spark-notices/ 原文目录。未来重建须重新取证，不得沿用旧字节记录。

## 门禁范围

```bash
npm run verify:licenses
npm run verify:licenses -- --scope=default
npm run verify:licenses -- --scope=spark
```

默认 `repository` 范围对旧 PAL 历史输出 `RISK-ACCEPTED` 提示，不再失败；该登记缺失或被改动时仍会失败。`default` 仅核验默认 SDK；它的 PASS 不代表公开仓库或历史已获授权。`spark` 对已评审、精确绑定、完整原文的冻结产物核验，任何 pending 或材料不匹配均在写新产物前失败。发布就绪门禁仍使用默认 repository 范围。

## 开发依赖与 Actions

兼容范围更新后，固定 Babel 7 修补版本和 serialize-javascript 7 修补版本，保留现有 TypeScript/Jest 主版本及 Cocos 依赖边界，没有使用 `npm audit fix --force`。

本轮末次 audit：26 个受影响包分组、29 个安装节点；节点中 25 moderate、4 low，high/critical 均为 0。排除 dev 后为 0。剩余公告涉及 deepmerge、glob、minimatch；不以跨主版本强制覆盖掩盖 API 兼容性问题。不能把该结果扩张为所有预编译、vendored 或浏览器代码的完整安全证明。

第三方 Actions 已固定到解析得到的完整 v4 提交 SHA，保留手动/可复用工作流入口、只读权限和 checkout 不持久化凭据的约束。未加入公开 PR 自动构建入口。

本轮未重新进行全历史密钥扫描，未访问 GitHub 安全告警设置。原始浏览器证据、日志、失败记录和冻结许可原文不作清理改写。未提交、推送或发布。
