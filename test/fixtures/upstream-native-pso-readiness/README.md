# U02: native prepared render PSO replay

**Specifically limited to actual normal draw cache reuse after a discovery frame.** The existing glTF color/depth/shadow oracle determines real draw packets. This fixture cannot certify that a general scene scheduler has enumerated all pipeline variants before its first submission. The new backend API alone is not a general cold-first-frame admission service.

Run on the newly integrated same-source WebGPU SDK, no stale tracked build:

```bash
AIR_SOURCE_ROOT=/path/to/frozen-checkout AIR_SDK_DIR=/path/to/frozen-checkout/build AIR_EXPECT_SDK_SHA=<actual SHA256> CHROME_BIN=/tmp/chromium AIR_RECEIPT_PNG_DIR=/new/output/png node tools/verify/upstream-native-pso-readiness.cjs
```

The existing authored `camera-shadow-deform` normal engine fixture is the scene and geometric oracle. Native calls are delegated unchanged except the explicitly labelled negative control: change one real async pipeline descriptor's fragment entrypoint to a nonexistent name, invoke the actual GPUDevice.createRenderPipelineAsync, and observe the actual rejection. No mock pipeline, injected Promise error, forced ready flag or replacement normal draw.

On each real OPAQUE/MASK discovery frame capture actual pipeline-state instance, input assembler including current sample count, and all three effective descriptor-set sources from the normal command buffer. On the same actual pipeline entries verify native failure, original slot retention, last-subscriber cancellation, same-key fresh owner, one independent cancellation with a surviving shared request, and successful native result identity stored in the actual draw slot. Record native Promise outcomes including late cancelled job and exact normal GPURenderPassEncoder.setPipeline identity of the subsequent same-pose replay; no synchronous material recompile for either prepared color or shadow PSO. Compare exact raw native RGBA8 bytes before/after replay. Preserve all original 12 color/depth/shadow captures; record two replay images. No physical-device claim.

A genuine first-frame gate will additionally require a coordinator to collect complete real draw packets before first submission and independently validate frame admission. This scoped native check intentionally does not reach or modify the global coordinator.

## Actual source-bound result (2027-01-01)

Candidate source HEAD `b03678b16fcf261424aa597e2c619f469a8b6216`, compiled dev SDK SHA256 `0fd47ec3f9f28e82aae24c47eabfbc61147d0e650b2eb25684ff90913671b518`, compiler receipt `e763d2f1bba5bc117d912cf550ed5436bba8af33e383459b50a154ca7b2d405a`, 1092/1092 exact mappings. Chromium 158.0.8127.0/SwiftShader. Natural runner exit **0**. Raw report, stderr/exit and all 14 native PNGs are frozen under `evidence/0fd47ec3/`; all PNG SHA256 match the report (14/14).

- Four original geometry states (OPAQUE and MASK, two morph poses each) pass color/depth/shadow mask oracle: 8192 / 4096 actual pixels respectively in each target.
- Actual OPAQUE and MASK color + shadow pass packets each include all three effective descriptor sources, one real vertex buffer layout (four active native attributes), sample count 1, actual targets rgba8unorm and r32float. All four valid shared async preparations make one actual native request, settle one independently cancelled subscriber, and resolve the surviving subscriber. Native result IDs in the real normal draw slot are 18/21 and 44/47.
- Two deliberately invalid fragment entrypoint requests fail with actual `GPUPipelineError`, reason `validation`, without replacing the existing valid PSO. Two all-cancelled GPU requests actually resolve later (IDs 20 and 46, since WebGPU native compilation is not cancellable); stale completion cannot publish over the subsequent valid owner 21/47.
- Four subsequent ordinary normal draws use the actual prepared native pipeline object in `GPURenderPassEncoder.setPipeline` (4/4); zero selected material synchronous pipeline recreations. Replay PNG and full native RGBA bytes are exactly identical to discovery frame for both OPAQUE and MASK. OPAQUE SHA256 `5d55b40639e053b43aefac55153d11590d72e1916a0ad3707646037e035c9c4f`, MASK `a25b65bc6ad99913fd2121026177ae0a5d663efb30d490f4524eb6537df80daf`.
- Eight actual asynchronous native calls: four successful shared owned jobs, two actual native failures, two abandoned but actually resolved. No unexpected GPU validation errors, page errors or external requests. The first discovery frame still used the normal synchronous path.

**Acceptance boundary:** actual prewarmed *replay* of specified material PSOs, not an admission gate for cold first-frame or every graph pass. This native fixture uses OPAQUE/MASK, not BLEND/double-sided; CPU-only candidate descriptor tests separately exercised non-default rgba16float/4×MSAA/transparent no-cull, layout and device-generation cases. Physical GPU, real native non-default blend/MSAA cases, and general scene coordinator/Worker integration remain unverified.
