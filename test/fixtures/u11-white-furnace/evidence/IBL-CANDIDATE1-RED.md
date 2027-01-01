# U11 IBL first opt-in candidate · actual measured RED

SDK SHA256 faa8432724a803b071fba404143bbb0a970f667d1298e45d822734d58893a031, compiler-map1092 exact and matched active candidate engine source. Candidate core commit bd54899698b23396184f6090f66ecd650f996981. The independent fixture extends baseline with the new loader option `iblGGXMultiscatter:true` and observes both true/false of the actual new macro. No core changes in this evidence branch.

Actual GL2 and WebGPU each 288 native cases; exit 2 denotes measured full gate rejection. All 144 opt-out cases per backend exactly match previous native stored and pre-output values. All four direct-only cases per backend are unchanged by IBL opt-in, and the environment/black/restore/one-unit Lambert controls remain valid.

| Opt-in white material | Both backends actual range | Within ±5%, per backend |
|---|---:|---:|
| Dielectric | 1.000000 | 48/48 |
| Pure conductor | 1.000000–1.001953 | 48/48 |
| Half metallic | 0.628418–0.828613 | 0/48 |

The white m=.5 worst case (roughness=1, N·V=1) returns .62841796875, not ≥.95. It is consistent with interpolating metal/dielectric F0 and then multiplying remaining diffuse by another (1−metal) factor. This is a candidate failure, not a revised acceptance threshold. Keep white-conductor gain and default/direct isolation; evaluate metal and dielectric energy independently before blending.

Run with AIR_TEST_IBL_COMPENSATION=1, AIR_SDK_DIR, AIR_BUILD_SOURCE_ROOT and AIR_CANDIDATE_SOURCE_ROOT (both source roots point to the exact candidate compiler source tree when the fixture checkout deliberately contains old engine source). Verify all compiler-map hashes first. Compressed raw receipt is `ibl-candidate1-red.json.gz`; use gzip-decompress before reading. Full reference numeric integration, white/black control data, native/stored comparison, legacy comparisons and explicit branch results retained.
