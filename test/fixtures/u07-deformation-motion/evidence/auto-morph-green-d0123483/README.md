# Actual automatic Morph indexed native motion PASS (bounded scope)

Integrated checkout HEAD febceae101e25842f5d775fe19708ae95ef998b2, actual
DEV d01234836c0e36c17d089d38c19d34d31ec4178468b8709dee12bc4bba82406f,
compiler receipt 9f2ac3206402d76e377deb35276d6e4a2249d450f802dc57a446bd99c294e26c;
1092/1092 exact sources, Chromium 158 software WebGPU. New actual
upstream-u07-auto-morph.cjs strict verifier naturally exited 0 for both
glTF cases. The raw report retains full actual automatic and independent
native authored readbacks, analytic oracle and source fixture hashes, plus
twelve actual scene PNGs. Existing native RED evidence remains unchanged.

- Actual GPU POSITION morph, unlit orthographic 96x96, ordinary rendering
  1572→1945 pixels, 909 changed; source model root stays fixed.
  Real automatic native texture selects mode 2, feedback 0 on first frame,
  0.9 after deformation. Its actual silhouette matches both independent
  indexed-geometry oracle and actual ordinary geometry: 1945/1945 IoU 1.
  1413 interior velocities nonzero, max analytic UV discrepancy
  0.00021597055288458122, depth error 8.881784197001252e-16. Auto vs separate
  real GPU authored render max channel error 1.52587890625e-05, all alpha
  values exactly equal. Explicit authored mode 1 retains priority.
- Reset: 1945/1945 current visible pixels invalid (alpha < 0) at first
  reset frame; all 1945 valid next stable frame, feedback 0→0.9, stable
  UV max 0.00036398115981215123.
- Hidden control returns native rigid raster mode 2. Pure real-time skin
  still renders actual geometry and explicitly rejects auto mode 0/feedback
  0, but the authored mode 1 oracle remains valid and matches native
  geometry, 1413 interior samples and same independent error.
- No native validation errors, page errors, or external requests.

Scope: one actual indexed, static GPU POSITION-morph target using native
RGBA32F displacement texture; no claim for packed-byte/CPU-precomputed
morphs, multi-target runtime validation, skin+Morph, automatic skin,
baked skin, alternate physical GPU/backend, full projection/camera-motion
matrix, performance, or visually complex production scene. These remain
separate acceptance topics; existing rigid/default and authored routes
must continue working.
