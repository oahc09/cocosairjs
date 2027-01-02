# G01 / U01 — pinned version compatibility closure (2027-01-01)

**PASS for the four admitted normal fixtures in each independent arm**, not a
security assessment, arbitrary-input loader certification, production reference
switch, or exhaustive cross-engine benchmark. Historical r186.1/r187 reference
catalog and original `reference-pilot.json` remain unchanged; original report
SHA-256 `5aa11944974eb228f72cd4b22766b754e3447c4a7358c80dd4bf4886fc8f14f0`.

## Actual pins and compile diagnostics

The official isolated `r187/package-lock.json` and `r188/package-lock.json`
remain unchanged. First offline restore genuinely failed ENOTCACHED; official
`npm ci --ignore-scripts --no-audit` restored each pinned package separately.
The actual npm cache archive bytes independently verified the full SHA-512
integrity from each lock; SHA-256, size, package.json hash, version, source paths
and source hashes are recorded in the native receipts. No alternate distribution,
execution of package scripts, or replacement of frozen performance reference.

`compile-migrations.json` is actual TS4.9.5 NodeNext compiler evidence on the
two isolated JavaScript distributions. The packages have no official .d.ts.
JS inference with dependency depth 2 is needed for three.module.js re-exports
(first depth-1 control falsely reported Color missing). No synthetic declarations,
old 0.186 @types, or source execution. The same eight legacy imports have zero
diagnostics on r187 and exactly eight TS2307 at eight source lines on r188;
AST inventory identifies exactly eight actual module references (not strings or
comments). Eight migration call examples and normal imports compile on r188;
a nonexistent named export yields TS2305 in both versions. The migration matrix
describes different semantics/required nodes/history/backend boundaries, and
is not a runtime certification of replacement effects. Legacy WebGLRenderer
and WebGPURenderer WebGL fallback must not be conflated.

## Native normal compatibility and separate comparisons

Same reviewed independently authored normal legal glTF input manifest
`f35dfbb0b9afdd93bb2e6ef501d7537d899f4e6b5e1ba8db7739763a826982`:
green triangle, non-primary linear-color triangle, PNG-textured opaque quad,
PNG alpha-mask quad. Independent ROI math, fixed 96×96, DPR1, single-sample,
orthographic camera, black background. Three uses no tone mapping, true sRGB;
Cocos uses HDR off/linear tone mapping and the existing vendor gamma2 encoding
(source `vendor/builtin-source/editor/assets/chunks/common/color/gamma.chunk`,
`src/air/assets/gltf/material/standard-effect.ts` and `material.ts`).
RGBA8 flat ROI tolerance pre-registered 2 bytes; actual every ROI max error 0.
Each version is served on its own loopback origin and every case on fresh
browser context. Every expected local GLTF/bin/PNG response and actual engine
module is SHA-bound to its pin; no cross-origin requests or local path fallback.
No arbitrary input or unsafe asset loading was tested.

Initial actual `e50606deda6e85c9d3f1f3a332291380a51be9ed563c90f36e67aac0bee0c6eb`
source 1095/1095, compiler binding receipt
`c5d8c4e0902caee9bb860c5237c0d8802325af82ba3bb554c98f1a0c502979b5`.
Chromium158 / SwiftShader WebGL2. Natural exit **1**, twelve actual PNGs
preserved in `initial-e506/`. r187 4/4 and r188 4/4 actual native passed;
all Cocos native images and pixels independently passed but four Cocos rows
failed the real HDR=false state check. Cause: design of the documented public
scene configuration; direct pipeline state assignment before scene activation
was superseded by default SkyboxInfo.useHDR. See scene-globals.ts:352-376 and
skybox.ts:231-239 initialization. No production engine bug established.
Corrected only Cocos fixture to public `scene.globals.skybox.useHDR = false`
before activation, retained exactly the same expected states and all ROI
thresholds. Same SDK source binding, four fresh Cocos native contexts actual
natural exit 0 in `corrected-cocos-e506/`; all four actual HDR=false,
toneMapping=1, two stable native frames, released scene, no GL/browser/external
errors. Shared and Three probe, canonical assets, runner and historical hashes
identical between runs. Therefore the previously observed two pinned version
results retain their exact input identity; no claim that the initial combined
process exited 0. `summary.json` binds independent receipts and exact inputs.

| Arm | Actual 4-case status | Color center (linear input 0.25,0.5,0.75) |
|---|---|---|
| Three r187 | 4/4 | 137,188,225,255 (sRGB) |
| Three r188 | 4/4 | 137,188,225,255 (sRGB) |
| CocosAirJS e506 corrected | 4/4 | 128,180,221,255 (gamma2) |

Three r187 and r188 native whole RGBA bytes and PNG bytes match all four cases.
Cocos matches whole native bytes in the three primary/masked cases and differs
as independently predicted on the linear-color case. Do not combine/average
different engine color transforms or infer parity of all other rendering.
All readback PNGs are actual native RGBA8 and representative images inspected.
This does not imply physical GPU coverage, timing parity, replacing a frozen
reference, unrestricted loader suitability, or confirmation/fix of a public
risk notice. CVE applicability remains NOT independently established; prior
reference only for trusted offline fixtures. No exploit or adversarial input
was created or executed.
