# U07 deforming geometry motion — frozen native diagnostic

Base 634c970893fab107469b568c1b9d6c704c2a0ee0, compiler-bound DEV SDK
8ebc781f13ddcd7961d9992a6a4409b90de976ea06abcac3e7327feb66162291;
1092/1092 source bindings and Chromium 158 software WebGPU.
Run `AIR_SDK_DIR=<built-sdk> CHROME_BIN=<chromium> node tools/verify/upstream-u07-deformation-motion.cjs`.
The strict aggregate exits 1 at the observed native skin validation error; the
morph branch completes. This is evidence of an unresolved implementation
boundary, **not** a claim of automatic motion support.

The source-authored GLB uses either a single POSITION morph delta or a pure
real-time two-joint skin (no morph). The model root remains fixed. The companion
native GPU oracle rasterizes a real triangle, not a bounding rectangle: the
previous screen UV minus current UV and positive previous eye depth are
independently checked against analytic barycentric interpolation. The oracle
feeds the public authored-motion path, not the automatic path.

| Case | Evidence |
| --- | --- |
| Morph | Actual engine pixels 1572 → 1945, 909 changed. Automatic mode 0, feedback 0, explicit unsupported reason. Hidden geometry control selects mode 2. |
| Authored morph | Actual mode 1 valid history, two current silhouettes each match 1945/1945 (IoU 1). Independent native oracle 1413 interior pixels; maximal UV error 0.000215971; depth error below 9e-16. |
| Skin (pure real-time) | Joint position moves from (0,0,0) to (0.45,0.25,0), actual SkinningModel and CC_USE_SKINNING true. All engine silhouettes 0 pixels. Device validation explicitly reports shader location 18 exceeds maximum 16. No authored or automatic skin rendering claim. |

The exact raw receipt is losslessly gzip archived, together with the ten native
readback PNGs. Blank skin images are genuine failed rendering. No hardware,
physical-device performance, baked skin, combined deformation or automatic
motion completion is established.

## Source and implementation boundaries

- `src/air/builtin/taa-auto-rigid-motion.ts`: collect rejects non-Model
  constructors and mesh.struct.morph; previous state stores world matrix and
  IA inputs only. Shader uses identical base position for current and prior MVP.
- `src/cocos/rendering/post-process/passes/taa-pass.ts`: unsupported path
  explicitly invalidates history; valid authored texture takes precedence.
- GLTF asset instantiation uses real-time skinning, not baked animation. Mesh
  renderer makes MorphModel; morph-rendering supplies real displacement and
  weight data. SkinningModel updates actual joint matrices and chooses UBO or
  joint texture. BakedSkinningModel is a separate path.
- WebGPUPipelineState.prepare emits shader attribute locations directly into
  GPU vertex buffers. Built-in effect metadata has multiple location-18
  entries (e.g. a_vertexId and a_texCoord1). The native error is real, but
  the exact offending compiled attribute needs descriptor capture; do not
  remove attributes solely on this source heuristic.

A correct auto path must snapshot actual per-model/submesh previous pose at
render/submission, track geometry generation and resource validity, and rasterize
native deformed indexed triangles with the same current/prior deformation
semantics and depth. Start actual morph GPU path; establish valid skin rendering
before skin motion. Preserve explicit authored priority, rigid/default behavior,
and fail-closed reset/cut/resize/device-loss/topology boundaries. CPU projection
of bounds is not an equivalent implementation.

## Exact independent non-temporal native skin reproduction

Run `AIR_BUILD_SOURCE_ROOT=<compiler source root> AIR_SDK_DIR=<built-sdk> CHROME_BIN=<chromium> node tools/verify/upstream-u07-deformation-plain-control.cjs`.
This is a separate fixture using exactly the same authored GLB, with temporal
rendering disabled, and passive native descriptor / shader observations. It
does not alter any shader or attribute or intercept validation. Aggregate exits
1 at the actual skin render failure; ordinary morph passes (1572 → 1945 pixels).
Skin still has no pixels and real pipeline validation at location 18.

The failed native descriptor explicitly binds float32x2 offset 80 location 18
(stride 88). Actual shader metadata includes a_texCoord1 at location 18.
The real compiler-generated WGSL entry instead declares only locations 4, 5,
0, 1, 3, 2. Crucially its first parameter is
`@location(4) @interpolate(flat) a_joints_param : vec4<u32>`.
No location 18 declaration exists in that native vertex module.

The existing `filterTranslatedWebGPUAttributes` in
`src/cocos/gfx/webgpu/webgpu-shader.ts:45–71` returns original metadata if
`@location(n)` is not followed directly by an identifier and colon. The actual
Tint decorated integer joint parameter violates that parser assumption, so the
entire original attribute list is retained. The otherwise inactive location 18
then reaches WebGPU's native device (maxVertexAttributes 16). This is a
separate skin pipeline issue, reproduced without U07 post-processing.
A proper fix handles WGSL attribute decorators and nested parentheses /
top-level comma parsing, remains conservative on unrecognized interfaces,
and retains all actual active inputs. It must not suppress GPU validation,
blindly delete real UV inputs, or compact shader locations unconditionally.
The regression can use this same original authored GLB. The raw native
descriptor, compiled vertex entry, shader metadata and four PNGs are in
`evidence/plain-frozen634c`. No fix or automatic skin motion is claimed here.
