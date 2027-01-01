# U02 explicit cold draw packet native readiness

This is a controlled actual WebGPU material-first-draw fixture using the ordinary PipelineStateManager cache and GFX command buffer, not an automatic scene-graph cold collector. The material contains actual opaque/depth-write and reversed-winding transparent BLEND (cull NONE) passes. The authored real camera/local uniform buffers and real Material tint resources are used by the actual native WGSL shader. A missing active global camera binding must reject preparation. A real offscreen AirMRT target is used, with actual rgba8/1x and non-default rgba16float/4x MSAA. A green deeper triangle is an additional depth control.

The explicit packet prepares native PSOs from actual framebuffer, renderPass, IA, material pass and three real descriptor sets before any authored graphics draw. Subsequent first ordinary command-buffer draw looks up the same PipelineStateManager cache, binds the three actual sets and exact native prepared pipeline identities. The oracle checks no synchronous material pipeline creation, three actual native draws, center red+blue blend (green deeper draw rejected) and clear outside. Native RGBA/HDR texture readbacks become two PNGs.

This fixture does not claim automatic Custom glTF graph admission, because its real late-bound camera/shadow render-graph resources are unavailable until graph setup. The separate upstream-native-pso-readiness fixture verifies real ordinary glTF OPAQUE/MASK after graph discovery. Only when the automatic graph itself enumerates all real packets before any submission may a complete scene-first-frame readiness claim be made.

Execution on an actual integrated source-bound SDK:

```bash
AIR_SOURCE_ROOT=/path/to/checkout AIR_SDK_DIR=/path/to/checkout/build AIR_EXPECT_SDK_SHA=<actual SHA256> CHROME_BIN=/tmp/chromium AIR_RECEIPT_PNG_DIR=/new/evidence/png node tools/verify/upstream-cold-packet-readiness.cjs
```

## Actual native result (2027-01-01)

**PASS scoped explicit cold draw packets only.** Actual candidate source HEAD `05f553e18ca2c7e6d1661aab1b5314fa302217a4`, dev SDK SHA256 `865d5d55369adbe34b339f853637c02e9e197ecee568e9b74b38b04bf50856b7` with exact compiler receipt `f6b1a9ec2be257284abcccb9f503919fed58cdc65f89563b6e504f20062258a8` (1092/1092). Chromium 158.0.8127.0, software GPU SwiftShader. Native second run natural exit 0, 30/30 checks, zero uncaptured GPU validation errors, page errors, or external requests, app closed. Two independently hashed native readback PNGs preserved.

The first attempt failed *before any packet or native pipeline* because the shipped Legacy minimal-effect JSON has no Custom per-frequency descriptors. Its actual stack from WebProgramLibrary.addEffect / makeDescriptorSetLayoutData is retained under initial-red. The fixture was corrected to supply the actual Custom shader frequency metadata for authored CCLocal, material Constants, and the vendor's actual CCCamera block, without any engine change or lowering a gate.

| Known actual target recipe | Real native asynchronous material PSO identities | First normal GFX draw native setPipeline identities | Sync material PSO creation | Native center RGBA |
|---|---|---|---|---|
| RGBA8 1x | 1, 2 | 1, 2, 1 | 0 | 128/255, 0, 128/255, 1 |
| RGBA16F 4x MSAA | 3, 4 | 3, 4, 3 | 0 | 0.5, 0, 0.5, 1 |

Before the first actual draws of each concrete target descriptor, exactly two real createRenderPipelineAsync calls resolve, zero draw/setPipeline/queue submits in its preparation phase, and no synchronous material pipeline creation. The first recipe is before any authored scene/fixture draw; the second is cold for its distinct actual target/PSO recipe (not globally the first draw of the process). For both recipes the three real normal GFX draws use actual prepared native objects, including the reversed-winding BLEND/cull-none overlay and deeper green opaque depth reject. Color/alpha values confirm expected half-red/half-blue blend, no green contamination, and clear outside [0,0,0,1]. The HDR target uses real 4x resolve. Valid camera/local uniform buffers are authored and actively read by the shader; absent active camera binding is rejected before creating any PSO.

The complete runner output, failure/exit logs and raw PNGs under `evidence/865d5d55/` are authoritative. PNG SHA256: RGBA8 `79aa7abab1f345e3c0a57d87344794267cdf6bbf9065aea1338456ab227f534b`, RGBA16F visualization `4346e56ab8f43d2c3e8b45d0175d6e54a91167495ce337fb9af5270184339df8`. The latter displays clamped RGBA16F actual native values as RGBA8 PNG; raw HDR center is reported separately.

This actual native cold packet verification does not claim the whole automatic glTF Custom graph admission, complete all-pass coverage, physical hardware, or Worker translation integration. The distinct native glTF OPAQUE/MASK replay case is retained as a separate evidence class.
