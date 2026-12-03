# AIR VFX timing pilots

This source-only review fixture accompanies
[the rendering skill](../../../skills/cocosair-rendering/references/vfx-visual-review.md).
It uses only original procedural geometry and the existing public AIR clock.
It is not a production VFX player, a Maneki file importer, or a GPU benchmark.

Serve the source root with a known `build/cocosair.module.js`. Open
`/tools/verify/vfx-review/` to trigger _Halo preview_ or _Rain preview_. For
deterministic review, with the repository's existing Playwright and PNG parser
resolvable:

```sh
AIR_VFX_BASE=http://127.0.0.1:48739 \
AIR_VFX_CHROMIUM=/path/to/chromium \
AIR_VFX_SOURCE=<SDK-source-commit> \
AIR_VFX_EXPECT_SDK_SHA256=<pinned-bundle-sha256> \
AIR_VFX_OUT=/tmp/air-vfx-review-new \
node tools/verify/vfx-review/verify.cjs
```

The output directory must not already exist. Save the per-frame PNGs and
`report.json` together; the report identifies each capture by SHA-256 and
contains actual region statistics, not a visual quality score. The source
commit is the caller's provenance label; with the expected hash set, the
runner verifies the served SDK bytes as well.

- **Halo:** off / anticipation / peak / decay / off at ticks 0/6/12/18/36.
  Compare direct sampling and fixed replay at tick 12. Exterior and reset
  are exact controls.
- **Rain:** the fixed sequence has an authored contact tick (18), not collision detection.
  At tick 17 the drop is visible above ground and the splash region is unchanged.
  At tick 18 the drop is gone and pixels still match idle. Splash starts at tick
  19 and develops at tick 23. One impact only; at tick 36 the full
  image matches rest again.
- **Capture:** two passive observations must have equal image bytes and leave
  counters unchanged. A deliberate zero-delta draw advances the draw/update
  counters but not the fixture tick or hit count.
- **Negatives:** constant bright halo, early splash, duplicate impact, and a hidden drop
  with unchanged simulation and splash.
  This is a visual-and-timing smoke suite, not a cross-engine parity claim.

## Recorded cloud run

[Phase sheet](phase-sheet.jpg) · [Compact receipt](cloud-receipt.json).
Chromium 158 with ANGLE SwiftShader WebGL2 passed at desktop DPR 1 and
narrow simulated-touch DPR 2, across two fresh contexts per profile.
The preview button succeeded in both profiles. The floor stayed at 38.0
mean green/blue before and at impact; it changed to 40.56 / 45.36 at tick
19 on the two profiles. The halo was brightest at tick 12. This is a
scoped timing and visibility result, not physical-device or art parity evidence.
