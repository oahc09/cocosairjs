# First-frame WebGPU color clears and buffer lifetime

This opt-in Chromium regression uses the ordinary AIR WebGPU bootstrap and an
unmodified presentable canvas. It checks every pixel of the first application
frame: a full blue clear followed by an inset red clear in the same frame.
The inset must be red and the surrounding area must retain its blue content.
The test only covers color clears, not depth or stencil.

The separate native offscreen draw binds one UBO through two descriptors. An
already recorded draw must still read the old red buffer after a resize; the
next draw through **either** descriptor must read the new green buffer without
the caller rebinding it. The old resource must be destroyed once, only after
its pending use is submitted or discarded. The test then creates and destroys
20 runtime EffectAsset/Material pairs, verifying colors, registry removal,
one native destroy per material UBO, and stable AIR logical buffer bytes. It
uses one reusable shader program; it does not claim eviction of shared shader
caches, live device-memory telemetry or buffer-view/indirect-buffer coverage.

## Reproduce

```sh
NODE_OPTIONS=--max-old-space-size=4608 AIR_OUT_DIR="$PWD/output/webgpu-lifecycle-sdk" npm run build
NODE_PATH=/path/to/browser-tools/node_modules \
AIR_EVIDENCE_BROWSER_EXECUTABLE=/absolute/path/to/chrome-headless-shell \
node tools/verify/webgpu/webgpu-first-frame-lifecycle.cjs \
    --bundle=output/webgpu-lifecycle-sdk/cocosair.module.js --software=1
```

The probe checks exact served SDK bytes and current source binding. It prints
JSON and exits nonzero on failure. Add `--lane=canvas` or `--lane=offscreen` to
isolate failures; omit `--software=1` for a separately provisioned native
Chromium renderer. SwiftShader acceptance does not stand in for physical GPU
or a multi-browser matrix. The probe does not change default WebGL2 startup.
