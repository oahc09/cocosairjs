# Codevember feedback-field probes

One local, reusable AIR sample adapter owns two 96 × 96 RGBA8 targets. Each fixed tick binds the previous color attachment to a compute-like fragment pass and attaches a **different** target to its writer camera. The presenter camera has greater priority and samples the **just-written** texture with a separate visibility bit. Both camera work and material binding use existing public AIR APIs; this does not add engine APIs, enable WebGPU, or depend on PR #32. No texture uploads or GPU-to-CPU transfers are used to advance the simulation.

- **Dissolve:** an eroding seeded silhouette emits an ash field on its boundary; ash advects upward and loses intensity. This field stores aggregate ash **per texel**, not unique particles or a 3D volume. The fixture's trusted Ignite button runs eight fixed ticks and Reset Seed restores the first field and image.
- **Magma:** a vent feeds heat into a fixed footprint; heat diffuses and cools while the heat-maximum channel persists as the crack-history witness. Not fluid motion or mesh reshaping.
- **Hive:** a seeded occupancy front expands next to a fixed hex-wall mask. Not an enclosed volumetric comb, optics, or a wet surface model.

Pause renders the live target without submitting the writer. Dispose unbinds and detaches both passes, retires both GPU textures, unregisters the event monitor, and rejects further operations on the old field. Recreating the field with the same seed starts from the same pixels with one writer submission.

## Reproduce

Build the pinned engine in an isolated checkout, keep the engine module at `build/cocosair.module.js`, and run:

```sh
FEEDBACK_CHROME=/path/to/chrome-headless-shell \
FEEDBACK_OUT=/tmp/new-codevember-feedback-evidence \
NODE_PATH=/path/to/existing/playwright-tooling/node_modules \
node tools/verify/codevember-feedback/verify.cjs
```

The output directory must not exist. The default admitted bundle is the archived `e29c73f` rebuild (`56cae0a9…`). If a fresh build stamps different metadata, set `FEEDBACK_EXPECT_SDK_SHA256` to independently measured bytes and optionally `FEEDBACK_SDK_SOURCE` to the independently checked Git commit. The source label is not a source-binding check by this runner; its direct check is the served bundle SHA-256. Playwright and pngjs are tooling only; no new production dependency. The browser route serves only the fixture and pinned engine bytes and checks the browser response SHA-256. Both desktop DPR 1 and narrow simulated touch DPR 2 use ANGLE SwiftShader WebGL2. The probe samples CPU bytes only in explicit witness calls and counts native GL `readPixels` in the steady eight-tick batch. Zero readbacks there, with 16 native draws. GPU-generated update marker **and the body of the screenshot** are checked. In the intentional stale-history failure the texture itself has advanced, but the presenter exactly shows the earlier scene; the oracle rejects that frame. The heat and occupancy checks count channel byte sums, not physical quantities.

## Gallery boundary

This is an isolated engine mechanism exerciser with a playable mini-pilot, not a replacement of Day 30 under the exhibition's PR #8. Its existing CPU geometry retirement and ash pieces remain. To migrate that scene, next make the world-space surface material consume the completed field in stable object UVs and let a GPU-driven ash layer consume stable per-cell/particle state. Keep orbit, pointer ignition, gust, landing and reset acceptance in the exhibit. The 96² controls cannot validate full 3D Magma/Hive/Dissolve or claim physical device FPS.
