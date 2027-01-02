# EX02 Layer archive · 2026-12-31

Reference branch implementation: [65f32e04](https://github.com/oahc09/cocosairjs/commit/65f32e045e1ce9d89282eed7bb10bd9de3564887).
Rendering/UI source under `tools/benchmark/upstream-examples/layered-texture/`; the eight previews show texels read back from the real texture, not an independently drawn substitute.

| Run | Before | After click (slice 3) |
|---|---|---|
| WebGL2 software | [initial frame](webgl2-before.png) | [changed slice](webgl2-after.png) |
| WebGPU software | [initial frame](webgpu-before.png) | [changed slice](webgpu-after.png) |

Both backends matched all **33,554,432 bytes** after the initial eight-layer upload, again after a single **4,194,304-byte** write, and again after a rejected two-region batch. A deliberately incomplete second source was rejected before any part of that batch reached the visible texture. The other seven layer hashes stayed equal; slice 3 alone changed. The byte figures refer to submitted GFX payloads, **not bus traffic or GPU time**. See [receipt](sdk-readback.json).

The first fresh build exhausted Node's default ~2 GiB heap. The same source built successfully with a single 3.75 GiB V8 heap, output isolated from shipping files. Chromium's first WebGPU launch with in-process GPU lost its Dawn instance; using the project's explicit Vulkan/SwiftShader backend let both backends run. This does not establish hardware GPU/Android, performance or independent sign-off. The 3D depth/mip, shared owner/view retirement and G03 completion gates are tracked independently; these images only prove the part exercised here.

```sh
NODE_OPTIONS=--max-old-space-size=3840 AIR_OUT_DIR=../sdk-ex02 node tools/build/build.cjs --format esm
SOFTWARE_GPU=1 CHROMIUM_PATH=/path/to/chromium AIR_SDK_DIR=../sdk-ex02 AIR_SCREENSHOTS=../ex02-frames node tools/verify/upstream-layered-texture-browser.cjs
```
