# Native actual auto Morph and pure real-time UBO skin history PASS

Integrated checkout HEAD 05f553e18ca2c7e6d1661aab1b5314fa302217a4; actual
DEV 865d5d55369adbe34b339f853637c02e9e197ecee568e9b74b38b04bf50856b7;
compiler receipt f6b1a9ec2be257284abcccb9f503919fed58cdc65f89563b6e504f20062258a8,
1092/1092 source hashes exact. Native Chromium 158 SwiftShader software WebGPU,
both actual glTF pages completed strictly, same-run natural exit 0. No page,
GPU validation, or external request errors. The raw receipt includes the exact
source fixture hashes, native actual per-pixel motion textures, independent
GPU authored readbacks, analytic oracles, and linked sixteen actual scene PNGs.

Both independently instantiated cases (pure POSITION morph and pure real-time
UBO skin) give the same geometry and correct actual engine auto field:

| Actual frame condition | Morph / Skin |
| --- | --- |
| Rest → deformed (weight / joint 0→1) | 1572→1945 visible pixels, 909 changed |
| Auto forward field | 1945/1945 against actual geometry and separate native oracle, IoU 1; 1413/1413 nonzero interior |
| Forward analytic max UV / depth | 0.00021597055288458122 / 8.881784197001252e-16 |
| Forward max channel difference vs separate native oracle | 1.52587890625e-05; all alpha exactly equal |
| Previous non-rest → return (1→.25) | 1665/1665 actual and independent silhouettes, IoU 1; 1187/1187 nonzero |
| Return analytic max UV / depth | 0.00028734528616575217 / 8.881784197001252e-16 |
| Return max channel difference vs separate native oracle | 1.52587890625e-05; all alpha exactly equal |
| Explicit authored control | Actual mode 1 priority and feedback .9; independent 1413/1413 interior |
| Hidden scene control | Native rigid raster mode 2 |
| Reset first / next frame | 1945/1945 invalid → all 1945 valid; stable max UV 0.00036398115981215123 |

Both visible automatic paths select mode 2 with actual history feedback
0→.9→.9; real current weight or joint transforms move while model world matrix
remains fixed. The pure skin second phase verifies actual previous **animated**
GPU palette, not bind pose or alias of current. Source uses actual remapped
native IA inputs and actual ordinary SkinningModel UBO, then compute copies
its real current rows after raster to owned GPU storage. Standalone source
shader/compute tests also verify two weighted influences and prior→return,
with zero validation errors; those independent tests are preserved separately.

This is bounded automatic motion support, not whole U07 acceptance:
only static mesh native WebGPU ordinary opaque indexed pipeline, float GPU
POSITION morph and pure real-time LBS UBO skin with confirmed interleaved
uint32x4 joints/float32x4 weights. Packed-byte or preblended CPU morph, real-time
joint texture, baked skin, morph+skin combined, other skin vertex formats,
complex mixed scenes, projection/camera movement interactions, physical GPU,
mobile performance and broad production acceptance are not established here.
