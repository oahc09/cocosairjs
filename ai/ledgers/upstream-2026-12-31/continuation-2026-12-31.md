# 2026-12-31 implementation checkpoint (not release acceptance)

**Decision:** keep the branch in development. Do not open a release-complete PR or sign any end-to-end gate from partial evidence. Original freeze 304d6b91; actual merged main ba13c1cf includes #112/#113; external #114 remains separate.

| Wave | What is demonstrated | What must run next |
|---|---|---|
| M0 | Disposition of 22/22 upstream observations, provenance receipts, version isolation, two legal glTF renders; four ownership decisions. | Complete migration/backward-compatibility contracts, mutable-source/unknown dispositions and full packaging inventory on one final candidate. |
| M1 | U02 abandoned AssetBank/decoder and failed-init recovery; U03 atomic subregion/preflight, real raw GPU bytes on both backends; U04 dynamic indexed-list draw; U05 capture/target/bubble stop contract; U06 native HBAO scale isolated by visible layer and real render frame; U13 legal fallback for empty GPU capabilities. | U02 actual Shader/PSO cancellation and readiness; U03 shared source/texture/sampler retirement and 3D/physical formats; U04 changing layout, morph, state cache and actual context/device loss; U05 Mask/DPR, scene switching and hybrid input; U06 scoped camera depth and AO; U13 native/raw ASTC and normal/color semantics. |
| M2 | #114 has external evidence for two U12 defects only. | U08 blur/Glow, U09 isosurface, U10 volume particles, U11 physical-material oracles, U12 full capture ownership, U14 sandboxed **trusted fixed** ESM consumers. |
| M3 / M4 | No integrated approval. | U07 original voxel/TAA water scene and U06 extension composite, then U15 one immutable candidate, full historical gates, authorized physical devices and independent acceptance. |

**Example coverage**: EX02 has an interactive gallery plus native dual-backend array readback and screenshots, not the complete source-sharing/3D scenario. EX03 has an independent dynamic-boundary fixture only, not the full recovery example. EX01, EX04–EX12 have not passed their required end-to-end runs. No physical performance/Adreno/Mali results; do not equate JavaScript submitted byte counts with bus throughput.
