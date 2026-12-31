# 2026-12-31 implementation checkpoint (not release acceptance)

**Decision:** keep the branch in development. Do not open a release-complete PR or sign any end-to-end gate from partial evidence. Original freeze 304d6b91; integrated main 1cd2abed includes #112–#115. #114 retains its own implementation and attribution.

| Wave | What is demonstrated | What must run next |
|---|---|---|
| M0 | Disposition of 22/22 upstream observations, provenance receipts, version isolation, two legal glTF renders; four ownership decisions. | Complete migration/backward-compatibility contracts, mutable-source/unknown dispositions and full packaging inventory on one final candidate. |
| M1 | U02 abandoned AssetBank/decoder and failed-init recovery; U03 atomic subregion/preflight, real raw GPU bytes on both backends; U04 dynamic indexed-list draw; U05 capture/target/bubble stop contract; U06 native HBAO scale isolated by visible layer and real render frame; U13 legal fallback plus native KTX2/BC4–BC5 capability fixes (see receipt). | U02 actual GPU particle five-pipeline cancellation/retry/shared key verified; general multi-pass scene readiness and other shader/PSO caches still pending; U03 actual shared source/sampler leases and native TEX3D update/retirement passed; EX02 full workflow and physical formats remain; U04 live same-Mesh layout & UBO view generation and controlled backend reloads passed; independent morph attributes, complete cache matrices and broader recovery coverage remain; U05 Mask/DPR, scene switching and hybrid input; U06 scoped camera depth and AO; U13 standalone ASTC and base glTF RG/BC5 normals/color roles verified on software dual backends; remaining physical and additional asset combinations. |
| M2 | #114 is merged and integrated. Its 11/11 browser and 47/47 Jest evidence covers two U12 defects only. | U08 blur/Glow, U09 isosurface, U10 volume particles, U11 physical-material oracles, U12 full capture ownership, U14 sandboxed **trusted fixed** ESM consumers. |
| M3 / M4 | No integrated approval. | U07 original voxel/TAA water scene and U06 extension composite, then U15 one immutable candidate, full historical gates, authorized physical devices and independent acceptance. |

**Example coverage**: EX02 has an interactive gallery plus native dual-backend array readback and screenshots, separate native source-sharing and 3D fixtures now pass; not the complete integrated scenario. EX03 has an independent dynamic-boundary fixture only, not the full recovery example. EX01, EX04–EX12 have not passed their required end-to-end runs. No physical performance/Adreno/Mali results; do not equate JavaScript submitted byte counts with bus throughput.


**本轮整合复验：** 在带 #114/#115 的 52b165b8 上重新构建 SDK（SHA256 `c22bc497…d267a`）。Chromium 158 软件 WebGL2/WebGPU 的 28 个格式/形状/字节偏移组合、共 108 项 mip/切片/压缩块检查，通过且与整合前测量逐项一致。11 套定向 Jest 共 150/150、全仓 TypeScript 与固定上游映射 1434/357 通过。这不是全仓 Jest、物理 GPU 或整份计划的签收。详细证据见 [native-ktx2-receipt.json](./native-ktx2-receipt.json)。

**交接优先级**

1. 从本分支最新提交另建本地干净工作树，先核对远端代码与主线，不用从空白重复实现。原始任务书的 22 条观测不等于 22 项功能已交付。
2. U13 已完成 standalone ASTC 的独立路径与软件采样。同一法线已编码为 RGBA/RG/BC5、有/无符号，经真实 glTF 材质对照像素及平均角误差（40/40）。还需完整业务资产组合及 Adreno/Mali。未提供 Adreno/Mali 时只阻塞该真机项。
3. 并行推进 U02 Shader/PSO 取消、U04 已验证 live layout 与受控设备重建，仍需独立 morph 与其他缓存/恢复矩阵；U03、U05、U06 其余项按上表。不要把硬件缺失当作阻塞全部 P0 的理由。
4. 再整合 M2–M4、EX01–EX12 和 U15。已有测试可逐项复验，不得将单个通过的切片代替整份任务书验收。

**ASTC recovery checkpoint**: same original environment was reset, original branch restored. Legitimate raw files4RED→4/4, focused19/19, full TypeScript, same-source SDK generated, 5 actual software render cases pass, 1 device-layout rejection. Direct native compute ASTC path is anomalous; verified fragment sampling instead, with recorded independent controls, not a physical GPU sign-off.

**U13/U02 integrated candidate:** software WebGL2 and WebGPU 40/40 real glTF normal evaluations, mean 0.1854°/max 0.3178° each, lit RGB exact parity; four color/data evaluations exact [13,64,144,255]. Actual native particle pipeline test6/6, draw195 bright pixels, same-key compile3 compute+2 render total (formerly6+4), immediate independent caller cancellation and native loss before release. See linked machine receipts. No physical/whole-gate signoff.

**2027-01-01 integrated source b55ef7fd:** same ESM SHA256 3b1404cdb646d931f850dc6ec41d9a4c30848cd4218c1b56b167bb731cc517ba; TypeScript, 26 suites299/299, fixed provenance1434/359 PASS. Software WebGPU UBO view 6/6; actual same-Mesh live layout remove/re-add and unchanged IA control 8/8 across WebGL2/WebGPU; same-source normal40/40, pipeline6/6, raw ASTC5 sampled/1 explicit layout unsupported, KTX2 both offsets28/28; true WEBGL_lose_context events and native GPUDevice.destroy each cause cleanup and controlled document reload of Meshopt, authored texture and material. Both backend images exactly match byte-for-byte including alpha128/texture4 colors. This is not in-place GPU self-healing or physical qualification. See integrated-checkpoint-2027-01-01.json.

**U03 and EX03 new evidence (2027-01-01):** Same-source ef3e28b1 / ESM SHA256 6c38c33575e14715bf4ebe1aef143fe34ffbb55c136223e6ab7d5749fbc1d00a; true WebGL2 and WebGPU nearest [255,0,0,255] vs linear [148,76,54,255] from one 16B accounted texture, linear consumer remained unchanged after its peer and source owner retired; final consumer returned texture bytes to baseline; independently tested WebGPU array layer red/blue views;100 measured release cycles per backend after five warmups, no engine-accounted drift (not physical GPU memory). Dual-backend actual TEX3D initial, padded 2x2x2 region and short second source rejection 6/6, every 208B incl unaffected mip exact. 9 focused suites93/93, full TypeScript and fixed source mapping PASS; see shared-texture-leases-receipt.json and volume-texture-regions-receipt.json. Controlled context reload rerun on same bundle, saved four actual 64x64 EX03 PNGs, zero channel differences and identical hashes. No final/physical signoff.
