# U02: material first-frame readiness diagnostic (2027-01-01)

**Status: actual dual-native diagnostic PASS; general material readiness service remains NOT IMPLEMENTED.** No core or benchmark threshold changes. This probe extends the existing independently authored `camera-shadow-deform/probe.mjs` real Custom pipeline scene/oracle without changing material implementation. The scene uses glTF OPAQUE and MASK, morph positions, a real directional shadow light, 256×256 native color/depth/shadow target readbacks. It does not claim that MASK is double-sided transparent BLEND, or that one scene covers every pass.

## Reproduction

Use a same-source SDK whose compiler binding validates from inside this worktree; `AIR_SDK_DIR` must resolve lexically to a directory directly under the checkout root (source map relative paths). A symlink to the original read-only built SDK is sufficient; do not rebuild or overwrite it.

```
AIR_SDK_DIR=.u02-sdk CHROME_BIN=/tmp/chromium AIR_DEPTH_BACKEND=webgl2 AIR_RECEIPT_PNG_DIR=/new-output/webgl2 node tools/verify/upstream-material-readiness-native.cjs
AIR_SDK_DIR=.u02-sdk CHROME_BIN=/tmp/chromium AIR_DEPTH_BACKEND=webgpu AIR_RECEIPT_PNG_DIR=/new-output/webgpu node tools/verify/upstream-material-readiness-native.cjs
```

For the original dual run, GL images were preserved before GPU images were written to the same output folder. Both backend directories in evidence were checked against their respective actual raw PNG SHA256 entries (12/12 each). Use separate directories as above when running the retained runner. The runner SHA256 during the captured run is `e1c6c0f2c1dbe56df3aca9946eff6a04c908bc2bd7f8f09e1fd4a325eb2f4749`. Exact base `62f5a119d204f604f6caf45ecdfe20bfed582423`, SDK `8ebc781f13ddcd7961d9992a6a4409b90de976ea06abcac3e7327feb66162291`, compiler receipt `ac2b508c65d190becbf5c3f2314cb8f90ab28de3650d8d6c5d7f68634cb50f9e`, 1092/1092 bindings. Browser Chromium 158 SwiftShader software GPU only. First invocation rejected an outside-root binding before opening a browser; retained initial error. Second invocation used the exact same SDK bytes through a sibling lexical path; natural exit 0.

The original native AssetBank is called with three concurrent same-key subscriptions, one cancelled after an observed HTTP request and two surviving. The local actual HTTP server waits 220ms and responds with the authored model. A separate route intentionally serves HTTP 503 until the engine exhausts its existing retry and the terminal promise rejects. A same-URL repair then serves the valid model; no fabricated native completion or replaced AssetBank implementation. At the end, normal instance disposal, AssetBank releaseAll, app.close. Observation wrappers delegate native operations unchanged; each GPU shader's additional compilation-info query observes diagnostics only and is never used to admit a frame. No external URL, no protected asset.

## Results

| Native software backend | Actual asset subscribers | Actual HTTP failure/retry | Native image oracle | Cleanup |
| --- | --- | --- | --- | --- |
| WebGL2 | twice: 1 abort AIR_E_ABORTED, 2 same-object refs, 1 HTTP request each | 5×503 → AIR_E_LOAD_FAILED → same URL 1×200 | 4/4 rows × 3 native targets, 12 PNG | bank0 / flight0 / app closed |
| WebGPU | same | same | 4/4 rows × 3 native targets, 12 PNG | bank0 / flight0 / app closed |

Both backends: OPAQUE 8192 occupied pixels in each color/depth/shadow, MASK 4096 in each, for both original and morphed position. All original geometry/edge-mask oracles pass. Native GL calls return no errors at each frame; GPU validation scope returns no error. Actual expected HTTP503 console errors are retained. There are no uncaught page errors or external network requests. Render targets are native offscreen readbacks, not screenshots of hardware scanout or first presentation.

| Boundary | WebGL2 native | WebGPU native |
|---|---|---|
| OPAQUE asset requested through settled | 5 engine shader wrappers; **0 real compile/link/PSO** | 10 native shader modules; **0 actual render pipelines** |
| MASK asset requested through settled | 5 engine shader wrappers; **0 real compile/link/PSO** | 10 native shader modules; **0 actual render pipelines** |
| app.run | 27 engine shader wrappers; no native compile/link/PSO | 54 native shader modules; no actual render pipelines |
| first OPAQUE color frame | 6 compile, 3 link, 3 PSO, 3 draws | 2 further native modules, 3 engine PSO, 3 synchronous native render pipelines, 4 submissions |
| first depth-extraction frame | 2 compile, 1 link, 1 PSO, 4 draws | 1 engine PSO, 1 synchronous native render pipeline, 5 submissions |
| first MASK color frame | 4 compile, 2 link, 2 PSO, 3 draws | 2 engine PSO, 2 synchronous native render pipelines, 4 submissions |

The first actual geometry frame creates separate OPAQUE color and shadow renderer variants including morph patches. For WebGPU these include true layout6/shadow `r32float` and color `rgba8unorm`; the MASK first frame creates distinct analogues. All 94 observed GPU module diagnostics completed without errors, but the engine currently does not await these as a general readiness promise. 13 synchronous render pipelines in total, zero createRenderPipelineAsync (separate native copy pipeline calls included; 6 are engine PSO entries). Therefore successful AssetBank completion cannot certify native shader/PSO readiness across this scene. The visible output is correct: this is an absent promise/contract, **not** a reproduced rendering malfunction or a defect in the documented AssetBank semantics.

## Source-first engineering recommendation (not implemented)

- `src/air/assets/asset-bank.ts:155–203` owns URL/ext resource identity and subscriber references, not PSOs. Preserve existing behavior; do not redefine its promise as ready-to-present.
- `src/cocos/render-scene/core/pass.ts:522–555`: tryCompile obtains variant wrapper; `src/cocos/rendering/custom/web-program-library.ts:1102–1163` chooses concrete program/defines and creates GFX shader. Effective model patches/morph/active camera also matter.
- `src/cocos/gfx/webgl2/webgl2-shader.ts:37`: GPU shader accessor is lazy; the actual compile/link/error work is in `webgl2-commands.ts:1541–1590`. `src/cocos/rendering/pipeline-state-manager.ts:40–71` caches the ordered four-component pass/renderpass/IA/shader identity and is called by actual queues/Custom executor. Merely compiling a source or creating a material cannot warm a concrete draw.
- `src/cocos/gfx/webgpu/webgpu-commands.ts:1499–1517`: native getCompilationInfo is observed as diagnostics/logging. `src/cocos/gfx/webgpu/webgpu-pipeline-state.ts:352–426`: final descriptor gets actual vertex layouts, attachments and sample count before synchronous native pipeline creation. `src/air/rendering/gpu-particle-pipelines.ts:95–125` is the existing bounded device-loss-aware subscriber/cache pattern, but specifically fixed particle descriptors.

Shortest reliable slice: an opt-in scene readiness operation (e.g. prepareFrame(scene, cameras, options)) scoped to explicitly enumerated active cameras/render recipe; real renderer queue construction must first gather concrete draw packets without advancing simulation or drawing. Route packets through the same actual pipeline-state manager/cache used by eventual draws. A resource-ready stage is independent; a pipeline-ready stage requires *every discovered packet* success. Return immutable coverage (per camera/pass, shader variant, vertex layout, RT/depth/sample descriptors, generation) plus finite timeout, abort, failure, and only then permit first submission. Use actual runtime render graph to include depth, shadow, additional light, transparencies, and multiple passes; unsupported or runtime-only variants report incomplete, never silently omit. Do not falsely describe a warm-up draw as first real submission.

WebGL2: invoke the same lazy GPU shader/PSO path ahead of first draw; native compile/link failures must reject. If KHR_parallel_shader_compile is usable, use its completion status before checking final compile/link; otherwise explicit synchronous fallback, not claimed asynchronous. WebGPU: factor the actual finished descriptor construction from createRenderPipeline, queue real createRenderPipelineAsync, capture module compilation diagnostics and rejection; publish only into the same draw-cache slot after native success and matching device/descriptor generation. Do not create a disconnected second PSO cache. Device loss, dirty scene/material/camera/format/IA changes invalidate stale keys. Per-key shared in-flight promise and independent subscribers borrow the particle pattern; cancellation settles only that subscriber, leaves surviving subscribers and explicitly disposes abandoned references. Failed entries are evicted and genuine retry permitted. Use Worker only for real serializable translation inputs, not pretend asset callbacks are worker-native PSO; verify translator source/version, macro/phase and backend key. Native device/context remains authoritative.

Next implementation acceptance (not run): with a real multi-pass recipe, native shader/pipeline failure must settle failed (native errors retained); one subscriber cancellation while another survives; same effective key one underlying actual compile; changed pass/format/device identity creates distinct preparation; all concrete first-frame PSOs are precreated before normal first submit and no new native compile for the same fixed scene, plus the current color/depth/shadow oracles. Include genuine transparent double-sided pass and additional depth/forward/shadow variants. Physical hardware latency/p95 and all-material/Worker coverage remain explicitly unverified.
