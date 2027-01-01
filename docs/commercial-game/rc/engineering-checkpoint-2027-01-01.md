# Commercial Game SDK: engineering checkpoint, 2027-01-01

**Draft for review; v1.0-RC is NOT signed.** This is neither a release nor a Steam/Windows acceptance report. No credentials, platform uploads, deploys or merges are involved.

| Work package | What was established | What remains |
|---|---|---|
| RC00 Baseline | Current main `c3ea6345`; ten work packages, 65 numbered items and 12 release gates tracked in [the work index](work-index-2027-01-01.json). | No independent acceptance; 36 partial + 6 partial/not signed + 23 not verified. None of the 12 gates is signed. |
| RC01 Repository | Production SDK from `c49c3f2b` built/packed/independently installed. Source map, TypeScript, formatting, WASM and package consumer checks passed. All 307 discovered Jest suites ran at fixed `c7ffa202` with unchanged project tests and release SDK. | 289 passed suites / 18 failed; 4,376 passed assertions / 295 failed; skipped or TODO: 0; 17 frozen titles not found. Details and root causes below. |
| RC02 SDK, CLI and assets | SDK 710 installed files; real template and 3 source-bound consumers. Reproducible 371-file game packs. GLB, Meshopt, Draco and KTX2/Basis tested using release files. | All-format visual/size/performance matrix, multi-platform delivery and final candidate confirmation not finished. |
| RC03 Windows | Static x64 PE packages for Rune Expedition, Star Tide Defense, Refraction Sanctum and newly created Crystal Trail. Current template can now go from Windows to Steam preparation without false identity mismatch. | Packaging on Linux is not a Windows launch, native GPU evidence or independent user input. |
| RC04 Runtime/performance | Real SDK browser and game-rule evidence; no performance threshold was relaxed. | Representative physical GPU/driver/performance/stress/AI/physics matrix not signed. |
| RC05 Stability | Real reset/resume and consumer/browser lifecycle witnesses, Star Tide autosave retry 62→1 and actual reload/recovery of the same package are scoped to their recorded scenarios. | Long soaks, power/restart, GPU-resource trends and platform save/rollback verification not signed. |
| RC06 Games | Rune: 102 seeded full deterministic campaigns (60 wins / 42 defeats); Star: six role/map combinations with deterministic resume; Refraction: 18 shipped levels solved and replayed. Actual browsers rendered all three. | Not a human playtest, cross-device visual/performance review, or signed product decisions. |
| RC07 Inventory/rights | 13 real SPDX 2.3 inventories: SDK, CLI, three Web games, four Windows stages and four sets of offline Steam templates. Eight desktop/Steam inventories independently rehashed over 581 entries including receipts. | `verify:licenses`: 1/18 FAIL; historic PAL redistribution grant is missing. Inventory is not a legal approval. |
| RC08 Steam | Local prepare/verify compares launch/Depot template files against an externally pinned SDK/stage receipt; wrong stage/payload/configuration rejects. | No actual AppID, depot, Steam API call, upload, private-branch install/update/rollback, Steam client or Deck verification. `eligibleForUpload=false`. |
| RC09 Sign-off | Reviewable evidence and explicit exceptions. | No independent sign-off. |

## Why the test gate stays red

The initial monolithic Jest run was killed after 1,278 s (exit 137, no complete JSON). **It did not pass.** On the fixed snapshot and same built SDK, 21 disjoint partitions covered the exact 307-file discovered set: nineteen × 16, two files, then the high-cost shader oracle alone (110/110, 138.367 s). All original partition JSON was retained. The [per-suite audit](frozen-test-audit-2027-01-01.json) contains all 18 failed suites, counts, 17 absent frozen titles, partition hashes and subsequent controls. Do not subtract follow-up passes from that original result.

Separate true-input controls on the same snapshot:

- Temp directory outside any Git repository: baseline 49/49; port-gap tooling 29/29. Supplying the actual pinned upstream made the file-map control pass, but strict smoke-30 was 40/41: there is no independent, current three-browser artifact bound to this release SDK.
- With the existing qualified EX02/Box3D runtime archive supplied, the workspace-dependency suite passed 25/25. This does not qualify the historical runtime as the new SDK.
- After restoring source files that matched their exact recorded hashes and the official MaterialX file, the 13 failed shader suites were rerun: 444 passed, 154 failed. Two historical fetch receipts remain unavailable (123 failures); the generated shader documentation rejects the SDK fingerprint of its recorded inventory (31 failures). The remaining three example-spec failures in the initial run include frozen status, line references and evidence-chain compliance. No receipts or titles were fabricated; no frozen thresholds or tests were removed.

## Reproduce or inspect

Use [the RC README](README.md) for source-build, offline install and product-audit commands and [the CLI README](../../../tools/commercial-sdk/cli/README.md) for desktop/Steam staging. Use a new output directory and trusted SHA pins; do not use a hash derived from unreviewed input as its own authority.

- [Shipped Web and source-checked artifacts](offline-candidate-2027-01-01.json) · [game evidence](product-evidence-2027-01-01.json)
- [Three desktop stages](desktop-staging-2027-01-01.json) · [new-template regression](template-windows-chain-2027-01-01.json) · [independent desktop/Steam SPDX checks](desktop-spdx-2027-01-01.json)
- [GLB / Meshopt / Draco](asset-format-2027-01-01.json) · [KTX2 / Basis readback](ktx2-source-decode-2027-01-01.json) (Canvas2D byte comparison of decoded RGBA, **not** finished GPU-material rendering).

The dedicated RC workflow is milestone-only, manually selectable for main; it adds no automatic PR job. Existing normal CI remains unchanged. No workflow was manually dispatched. The next release decision requires: restore legitimate historical evidence or requalify under a separate current campaign (never backdate), finish the new independent browser matrix, resolve the PAL grant and verify final deliverables on authorized target systems.

Additional targeted regression: [Star Tide autosave controlled quota failure](star-tide-autosave-2027-01-01.json). The original 307-suite report is unchanged and remains red.

Additional [three genuine Rune builds and slot isolation](rune-three-builds-2027-01-01.json) and [fixed-tick controlled timing](star-tide-fixed-tick-2027-01-01.json). No change to the full frozen Jest result or target platform acceptance.

Additional [Rune local progression forward-version protection](rune-progression-2027-01-01.json), a normal reload with actual campaign save retained. Local idempotence is not Steam achievement/stat verification.

The continuous 20-minute Star Tide attempt was interrupted by the cloud reset after the last observed upgrade at tick12825 (host elapsed434.703 s). See [interruption record](continuous-star-tide-interruption-2027-01-01.json). Raw local receipts were not recovered; this is not an accepted complete campaign.

After original cloud recovery, [navigation drill](navigation-drill-2027-01-01.json), [Refraction whole guided UI](sanctum-guided-ui-2027-01-01.json), [puzzle minimum move/depth](sanctum-depth-2027-01-01.json), and [actual asset provenance register](asset-register-2027-01-01.json) were measured against the rebuilt-from-pinned-release a906 snapshot. The 162.786-second guided traversal and 75 minimum steps show a depth risk; there is no independent first-time human duration evidence, so the 60–90 minute gate remains open. Source/asset claims are not approved legal grants.

Additional actual [sprite atlas, bitmap font and sound loader](atlas-font-audio-2027-01-01.json) and [trusted keyboard/menu remapping](tide-keyboard-2027-01-01.json). These are restored software-browser results, not physical-device acceptance.

[Strict CLI asset formats and decoder limitation](cli-formats-strict-2027-01-01.json): explicit `.atlas/.fnt/.gltf/.ktx2` delivery and actual atlas/font/triangle glTF work under the existing policy. KTX2 bytes are correct, but the reviewed Basis decoder uses dynamic JavaScript evaluation and initialization is rejected by that policy; an upstream reviewed compatible build is still required. No execution policy change.

[Packed production desktop host configuration](desktop-host-static-config-2027-01-01.json) explicitly disables devtools; existing sandbox/Node restrictions and policy remain. This is actual packed artifact/static verification only, not Windows launch or a signed host review.

A **separate new uninterrupted 20-minute Star Tide victory** was completed after the reset, not resumed or spliced. [Actual current-content continuous run and terminal reopen](continuous-star-tide-victory-2027-01-01.json) records the exact a906 input, 36,000 normal game ticks and 1,219.288 wall-clock seconds, three chiefs, actual same-profile reopen. The earlier interruption is retained as history. One navigator/one map/low software-browser playthrough does not complete the broader RC06-B2 role/map/defeat/native-device matrix.

[Measured actual six-bus audio lifecycle](audio-mixer-2027-01-01.json) uses the supplied short project sample and real browser decoder/playhead, including voice limit and release, mute/fade/persistence. Physical listening and target audio remain unverified.

[Remaining 29 item execution routes](remaining-29-evidence-2027-01-01.md) separate lightweight software-browser next steps from physical devices, external authorization, independent review, and the older still-red gates.

[Current Star Tide explicit pressure witness](star-tide-pressure-current-2027-01-01.json): after a same-cloud transient disconnect, exact f6b80613 source and the pinned SDK were installed and packed anew; six five-second windows (three High, three Low), 1,800 actual sampled frames, all had 500 visible enemies, 300 projectiles and 1,000 visible sparks. Actual software WebGL2 screenshots were inspected, no runtime or HTTP errors. RAF P95 16.7–16.8 ms / P99 16.8 ms; mean measured fixture/world-draw CPU 2.425 ms High vs 1.755 ms Low (27.6% less). No reduction in entity count; quality intentionally reduces visual detail, so the screenshots are not pixel-equivalent. This is not GPU execution, presentation timing, combat AI, real target GPU pressure acceptance or independent aesthetics. RC04-03 and RC06-B3 now partial; 27 remain not verified. Prior frozen gates and all 12 independent-signoff requirements remain unchanged.

[Actual Rune English/Chinese paired product screens](rune-bilingual-current-2027-01-01.json): current f6b80613 installed package, seed11 Alchemist through a real complete 169-command mouse-controlled campaign, every result matched the independent pure-rules state, all three bosses and victory; 11 actual screen pairs (22 screenshots) include title, roles, route, battle, reward, shop, event, rest, boss, result and settings. In the sampled 1280×720 images, Chinese glyphs, major statuses, and actions are readable. Prototype repeated seal/silhouette art, disabled route contrast, comprehensive accessibility/UX and actual listening/target hardware remain unresolved, and there is no independent commercial visual approval. RC06-A3 is now partial; 26 items remain unverified, 0/12 gates signed.

[Actual Refraction three-theme static-batch A/B](refraction-ab-current-2027-01-01.json): current production chunk5 compared with a separate diagnostic chunk1 with identical baked tile geometry. Actual levels 0, 4, 8 (Obsidian/Garden/Aurora), six independent UI runs and 18 screenshots for start, rotated camera and solved: all 9 framebuffer pairs, matching rule and camera state, **zero changed pixels** at 1280×720. All 90 logic tiles retained, 90→8 renderers; nonzero draw calls per observed rendering sample 227→63 for Obsidian/Garden, 336→90 for Aurora (zero-draw intervals retained in mean). Actual software RAF mean/p95/p99 remains slow; Aurora mean worsens from 89.2→92.9ms despite fewer calls. PBR standard materials, ordinary directional shadow, ambient and local lights are used by the real scenes. No physical GPU/VRAM/GC, IBL/postprocessing, 4K UI, independent visual or full repeated target-device performance acceptance. The first harness clicked the center plus a redundant half-size offset and timed out; retained; fixed only the independent test harness. RC04-01, RC04-02, RC06-C3 are now partial. 23 items remain not verified; 0/12 signed.
