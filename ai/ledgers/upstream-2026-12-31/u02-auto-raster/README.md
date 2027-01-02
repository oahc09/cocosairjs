# U02 — actual single managed offscreen graph preparation (2027-01-01)

Status: **native scoped PASS**, not whole-graph acceptance. Exact software-GPU
SDK SHA-256 `f808f75e3fbbbcbc04a0c328b4b7ee8d62034f9013f398dc3f243e4ff6c11ee1`;
compiler-map verification compared 1094 files, zero mismatches, receipt SHA-256
`26882bff89fd5701329aebd18a88c2c73ad72a081af733b2f6c1124bff0e7e3f`.
Primary candidate source worktree HEAD `accbe43`; source binding is the exact
evidence, not the commit alone. Chromium 158.0.8127.0, SwiftShader WebGPU.

Actual path `WebPipeline.beginSetup/addRenderPass/addQueue/addScene/endSetup`,
then public optional `executePreparedRasterGraph` on a paused engine. Uses real
ordinary GLTFLoader authored opaque + alpha-mask materials, renderer-only
scene update, actual Custom graph/culling/global+material+local DS and native
pipeline creation, then the same normal DeviceRenderPass/DeviceRenderScene draw.
No game/Director frame or native discovery draw after app initialization.
Explicit readback declaration on the actual resource descriptor adds TRANSFER_SRC
for the independent native color oracle; no synthetic PSO packets or image.

Four fresh pages, nine graph attempts:
- Cold: two actual async native starts and both native successes precede two
  setPipeline/two indexed draws/one graphics submit, no synchronous graphics PSO creation.
- Warm cancellation: no graphics work; previous successful texture/native texture,
  framebuffer and renderpass identities and output remain intact. Warm recovery
  reuses both exact prepared pipelines and previous successful target, 2 real draws.
- Fresh cancellation on actual first native launch: one async start, zero draw/submit,
  zero new device passes/textures retained; rebuilding operates on two new native
  async completions before drawing.
- Fresh stale: two actual native successes, then camera mutation stamp rejects
  before any draw/submit, zeros new device passes/textures. Restoring and rebuilding
  the actual graph uses still-valid two native pipelines and produces the same visual result.
- Unsupported second real raster: rejects before any native PSO or draw/submit;
  rebuilding admitted graph succeeds through two actual async completions.

All five successful attempts have exactly two prepared packets/two native PSOs
and 2 drawIndexed; all four rejection attempts have zero graphics commands/submit.
All four pages retain unchanged Director frame count, no prior native draw,
no browser/runtime/native validation/external network error, graph consumed,
application closed. Every PNG (6 total, including warm cancellation's prior
successful output) is byte-identical SHA `638305a3b02331421bc80188b74e8ee0c0fbbc5010e93e2a783aed40d2522486`.
Independent native readback SHA `79aafa6cb29bd0c60ed3c0a7e4ffe0760954172817401f4c33a3c5d5ed90babb`;
1242 red opaque pixels on left, 598 green alpha-masked pixels on right,
0 other colored pixels (128×128). Actual screenshot inspected visually.

Receipt `raw.json` and `exit.txt` preserve the natural process exit 0. CPU
43/43 (three suites) was run before the native build. No physical GPU/timing
claim. This is precisely single ordinary offscreen RasterPass/Queue/Scene,
managed terminal, no graph reads/subpass/instancing/probe/shadow/transmission/
complex graph expansion; unknown work is explicitly unsupported, not ready.
Previous concrete packet MSAA/BLEND coverage is distinct and does not imply
automatic multi-pass graph readiness or end-to-end startup service.

## Final guard-inclusive same-source rerun (2027-01-01)

The independent managed-attachment admission patch `cfc228062f2e92ceaa2389c1c26320c963cbe1f1`
rejects foreign resource kind even when its trait incorrectly claims MANAGED,
illegal dimension/usage, multisample attachment and discard-only terminal.
Focused and adjacent CPU suites 48/48; full TypeScript exit 0. Its actual
guard-inclusive SDK has SHA-256
`a7be95c88912e5d581186d078ca8d111188950b5fc7636b17f444e1b9ee6d4e3`,
compiler map 1095/1095 exact, receipt
`9c5f4663f285b70f5c801a9f354c6bfc119c4192e43e11c9a9f2861533d257d0`.
Primary source HEAD `16db114`; the exact fixture hash is
`b37bcec4ed62c07c8c8fc876882fe1fb028442bb92f4c635128e25526cf85fa5`.
The complete four-page, nine-attempt native test reran naturally with exit 0
and Chromium 158.0.8127.0. All six new PNGs were directly compared to their
old-test counterparts; every pair is byte-identical. No pre-graph draw in any
page; no validation/page/external errors, all four pages closed. This rerun
does not widen the admitted graph scope. Original and final raw receipts,
real screenshots and unmodified exit files are preserved separately.
