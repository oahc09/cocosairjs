# Code First — local GPU volumetric particles

**Backend contract:** WebGPU uses native compute and optical integration. WebGL2 has a separate, explicit soft camera-facing billboard fallback, not equivalent extinction, volumetric shadowing, or deterministic simulation. No browser or software GPU is a substitute for physical mobile/desktop acceptance.

## API outline

- Call createAirVolumetricParticleField(app, { count, width, height, sliceSize, slices, seed, profile, resolutionScale }) after the active WebGPU application initializes. Supported count is 1–50,000; slices 4–48; each slice 8–64 square; resolutionScale 0.25–1. These are functional input limits, not frame-rate guarantees.
- A field owns its GPU particle storage, two uint atomics per local cell, independent RGBA16F local 2D slice atlas, low-resolution premultiplied optical color and R32F depth guide, and uniforms. One GPU pipeline family is shared across compatible native-device requests; fields themselves share no simulation data.
- Provide a separate same-size output texture and **already submitted**, single-sample, shader-readable opaque color and depth from the same device. getAirVolumetricOpaqueAttachments(camera) accepts an ordinary full-viewport Cocos Camera rendering to RenderTexture (color linear or sRGB decoded by hardware). Depth is WebGPU [0,1], matrix is column-major inverse view projection, finite near/far. Do not pass the swapchain's discarded/inaccessible depth, unresolved MSAA, a partial viewport, reverse-Z, or an infinite projection and expect an equivalent result. Use a separate output and do not mutate borrowed textures.
- stepAndDraw({dt:1/60}, draw) updates GPU state, accumulates densities/emission, integrates the optical result, then depth-aware composites it. dt must be positive and ≤1/30; use fixed substeps for larger deltas. draw(draw) alone pauses simulation; moving the bounds or changing lighting does not rebuild an unchanged atlas. reset(seed) returns the deterministic GPU field to its initial seed; if an explicitly supplied initialState was provided, it restores that initial data instead. To clear optical contribution set density, emission, uniformDensity and uniformEmission to zero. resize(w,h,scale) asynchronously replaces local optical attachments, generation changes; old borrowed handles retire. dispose() removes owned resources and is idempotent.
- Independent volume instances may be composed into alternating separate outputs in a deliberately chosen order. The current API does **not** jointly integrate interpenetrating media or provide order-independent overlapping volumes. Use the actual scene opaque capture as the common depth source.
- airVolumetricParticleCapability() returns native/fallback/reason. createAirVolumetricParticleFallback(app,{parent,count,profile}) uses the existing CPU particle processor with capacity ≤4096 and an authored soft alpha texture. It explicitly reports billboard-2d, opticalDepth:false, selfShadow:false; it does not simulate native volume parity.

## Algorithm and provenance

Reference direction examined: three.js PR #36137, commit 66e8c9b1d96946332886b8d14f13aff911b8efc1 (2026-12-26). Original reference uses particle GPU state, slice accumulation, low-resolution marching, opaque depth and shadowing; this AIR implementation uses an independently authored fixed local axis/slices rather than the upstream view-aligned layout or material graph. It allocates no scene-wide voxel grid and doesn't sort particles on CPU.

GPU order: (optional) seeded particle reset or integrate, zero bounded integer accumulator, trilinear eight-neighbor scatter, local tiled rgba16float resolve, ray march, per-pixel conservative depth-guided upsample/color combine. Quantization 65536 and count≤50000 guarantee that even a worst-case single cell does not exceed uint32 capacity with rounding. Density is scaled by number of local cells/count; slices are local to the moving world AABB. Padding tiles clear. Ray length is world distance from unprojected near plane to the earliest AABB exit/opaque intersection. Per-segment T=exp(-sigma*ds); radiance is accumulated front-to-back with premultiplied alpha and finite uniform emission integral. Directional Henyey–Greenstein relative phase, ambient, and up to eight local light march samples are opt-in controls. Near occluder rejects a farther low-resolution depth sample; conservatively under-filled edges are possible, not equivalent full-resolution rendering.

The debug atlas has local density in R, emission in G; B/A reserved zero. It is a borrowed native resource: do not call destroy or write into it. Debug views are diagnostics, not a CPU render path.

## Run the examples

Build the SDK, use the repository dev server, then open one of:
- /volumetric-smoke/ (1,000 particles)
- /volumetric-fire/ (10,000 particles)
- /volumetric-fog/ (50,000 particles)

Each has actual light toggle, ray-step selection, pause/resume, fixed-seed reset, moving field and slice atlas view; use ?renderer=webgl2 for the explicit billboard fallback. Native WebGPU is preferred; if not supported (navigator.gpu absent) the example uses labeled WebGL2. If native device initialization itself fails it reports the error rather than silently claiming equivalent optics. ?step=1 selects the real engine StepClock for controlled testing. The examples use a dedicated stage container so engine-owned canvas sizing never obscures the controls.

## Evidence and acceptance boundaries

Recorded receipt: ai/ledgers/upstream-2026-12-31/ex08/final-native.json. Same-source ESM, source-bound 1080 paths; Chromium 158/SwiftShader. 14 homogeneous and depth-clipped optical oracles max relative error 0.0554%, eight exact slice samples, native opaque-depth edge 0 leaks and 2,210 visible samples. Actual Cocos opaque scene has 2,431 near-slate pixels unchanged and 15,974 absorptive visible samples. Native 1k/10k/50k field steady updates over nine frames had zero GPUBuffer.mapAsync calls and only 18 small uniform writes. Seed/reset and pause exact. Movement retained atlas identity; outside/clear optical output equal, cleared atlas zero; resize honored generation and old native texture rejected by a real scoped submit, field accounting 192,000 → 109,056 → 0 bytes. Initial WebGL2 screenshot failed the intended upward smoke direction; native cone source points −Z, so +90° X and a generated alpha sprite corrected actual visible region from zero to 4,009 changed pixels above y150. Native alias/GL error checks passed.

The three actual example entries and fallback were exercised via browser interaction (ordinary locator clicks and controlled StepClock); their draft status is deliberately retained. Source and screenshots are locally authored. Run:
  AIR_SDK_DIR=... CHROME_BIN=... node tools/verify/upstream-volumetric-particles-native.cjs
  AIR_SDK_DIR=... CHROME_BIN=... node tools/verify/upstream-volumetric-particle-examples.cjs

**Not yet accepted:** physical GPU 720p/1080p/back-screen 60 warmup/300 measured frames ×3, physical P95 frame budget, Adreno/Mali, full gallery promotion and final whole-plan regression; 1/2/4 independent fields proven in software only. Future budget ladder must choose count, sliceSize, slices, resolutionScale, raySteps and shadowSteps together on the actual target GPU. No hardware 60FPS statement. This component does not implement joint overlapping optical media, world-space rotated medium transforms or general physically correct multiple scattering.
