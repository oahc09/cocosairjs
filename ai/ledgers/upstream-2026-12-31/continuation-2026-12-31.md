# 2026-12-31 implementation checkpoint (not release acceptance)

**Decision:** keep the branch in development. Do not open a release-complete PR or sign any end-to-end gate from partial evidence. Original freeze 304d6b91; integrated main 1cd2abed includes #112–#115. #114 retains its own implementation and attribution.

| Wave | What is demonstrated | What must run next |
|---|---|---|
| M0 | Disposition of 22/22 upstream observations, provenance receipts, version isolation, two legal glTF renders; four ownership decisions. | Complete migration/backward-compatibility contracts, mutable-source/unknown dispositions and full packaging inventory on one final candidate. |
| M1 | U02 abandoned AssetBank/decoder and failed-init recovery; U03 atomic subregion/preflight, real raw GPU bytes on both backends; U04 dynamic indexed-list draw; U05 capture/target/bubble stop contract; U06 native HBAO scale isolated by visible layer and real render frame; U13 legal fallback plus native KTX2/BC4–BC5 capability fixes (see receipt). | U02 actual Shader/PSO cancellation and readiness; U03 shared source/texture/sampler retirement and 3D/physical formats; U04 changing layout, morph, state cache and actual context/device loss; U05 Mask/DPR, scene switching and hybrid input; U06 scoped camera depth and AO; U13 standalone raw .astc implemented and sampled on two software backends (see raw-astc-receipt.json); remaining normal reconstruction, glTF pixel/color semantics, and physical formats. |
| M2 | #114 is merged and integrated. Its 11/11 browser and 47/47 Jest evidence covers two U12 defects only. | U08 blur/Glow, U09 isosurface, U10 volume particles, U11 physical-material oracles, U12 full capture ownership, U14 sandboxed **trusted fixed** ESM consumers. |
| M3 / M4 | No integrated approval. | U07 original voxel/TAA water scene and U06 extension composite, then U15 one immutable candidate, full historical gates, authorized physical devices and independent acceptance. |

**Example coverage**: EX02 has an interactive gallery plus native dual-backend array readback and screenshots, not the complete source-sharing/3D scenario. EX03 has an independent dynamic-boundary fixture only, not the full recovery example. EX01, EX04–EX12 have not passed their required end-to-end runs. No physical performance/Adreno/Mali results; do not equate JavaScript submitted byte counts with bus throughput.


**本轮整合复验：** 在带 #114/#115 的 52b165b8 上重新构建 SDK（SHA256 `c22bc497…d267a`）。Chromium 158 软件 WebGL2/WebGPU 的 28 个格式/形状/字节偏移组合、共 108 项 mip/切片/压缩块检查，通过且与整合前测量逐项一致。11 套定向 Jest 共 150/150、全仓 TypeScript 与固定上游映射 1434/357 通过。这不是全仓 Jest、物理 GPU 或整份计划的签收。详细证据见 [native-ktx2-receipt.json](./native-ktx2-receipt.json)。

**交接优先级**

1. 从本分支最新提交另建本地干净工作树，先核对远端代码与主线，不用从空白重复实现。原始任务书的 22 条观测不等于 22 项功能已交付。
2. U13 已完成 standalone ASTC 的独立路径与软件采样。接下来把同一法线编码为 RGBA/RG/BC5，经过真实 glTF 材质对照像素及平均角误差。现有 BC5 双通道采样不是法线重建。未提供 Adreno/Mali 时只阻塞该真机项。
3. 并行推进 U02 Shader/PSO 取消、U04 顶点布局变化和真实设备丢失/恢复；U03、U05、U06 其余项按上表。不要把硬件缺失当作阻塞全部 P0 的理由。
4. 再整合 M2–M4、EX01–EX12 和 U15。已有测试可逐项复验，不得将单个通过的切片代替整份任务书验收。

**ASTC recovery checkpoint**: same original environment was reset, original branch restored. Legitimate raw files4RED→4/4, focused19/19, full TypeScript, same-source SDK generated, 5 actual software render cases pass, 1 device-layout rejection. Direct native compute ASTC path is anomalous; verified fragment sampling instead, with recorded independent controls, not a physical GPU sign-off.
