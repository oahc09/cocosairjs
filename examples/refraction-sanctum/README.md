# Refraction Sanctum — native CocosAirJS 3D puzzle benchmark
12 distinct introductory levels, three themes, four optical mechanisms. Native R12 WebGL2 scene, orthographic camera, directional lights, MeshRenderer/builtin-standard tiles and mirrors, native unlit beam meshes, genuine 3D camera ray picking, and native UI. Discrete game light rules, not optical physical simulation.

From repo root:
```
node node_modules/typescript/bin/tsc --strict --target es2020 --module es2020 --outDir examples/refraction-sanctum/rules tools/recipes/refraction-sanctum.ts
node node_modules/typescript/bin/tsc --strict --target es2020 --module commonjs --outDir examples/refraction-sanctum/rules-check tools/recipes/refraction-sanctum.ts
```
Use pinned SDK R12 tarball via npm, add {"type":"commonjs"} inside rules-check, then `node serve.cjs` from example. Native input via board click or panel selection, rotate/slide, camera orbit, reset, hint, next. Versioned command history save, English/Chinese, audio service/settings. Save failure rolls back dispatched action; normal persistent-profile recovery still needs actual test.

Verified: deterministic 12 unsolved starting states and exact level solutions, replay restore and reset. Actual native 3D 12/12 playthrough via real mouse, first mirror via actual camera ray, 23 puzzle commands, camera orbit, three visual themes, 4 mechanisms, ending, per command exact equality with independent CJS rules. 72,676 native WebGL draw calls, zero page/HTTP errors. First camera/UI failure (3D camera overwrote UI; invalid boolean metallic property interrupted scene) retained; fixed UI camera priority 10 plus depth-only clear and numeric metallic. Software GPU only. Current boards are 1–5 move introductory puzzles, not a 60–90 minute commercial experience; scene lighting/material quality, richer content, responsive 4K UI, actual native profile recovery, physical GPU and Windows/Steam acceptance remain open.

## Current R01 lighting/geometry profile (18 levels)

The current build includes 18 authored levels and three themes. The legacy forward renderer uses the last attached ordinary directional as its main light, not additive ordinary directionals. The older board accidentally selected its 400-lux fill. The game now has one verified 42,000-lux key directional, an ambient fill, fixed-area 1024 shadow map (9 samples), a shared unit chamfered tile mesh and a deterministic maximum of four native sphere lights at source/received sites. Each local light only affects rendering and cannot change the discrete beam masks, score, commands or storage. Shadows and local spill are actual engine raster results; they are not fake changes to the puzzle oracle.

`node --test board-finish.test.mjs` validates closed outward chamfer geometry and all 18 levels' light selection against the actual rule implementation. The current C portable pack uses content revision 4, declaring board-finish.mjs as an explicit game dependency. Revision 3 stays supported; unchanged engine/audio/level pack bytes are reused. No inference about Steam download/disk usage or legal clearance follows from these local pack sizes.

The current quality acceptance record describes screenshot parity, native shadow/spill toggles and test scope in `docs/commercial-game/render-quality-r01-2026-12-23.md`. Shader/IBL/advanced post effects, art direction against external reference, physical GPU/Windows/Steam and target performance remain separate.

## R02 static board batching (current revision 5)

The 90 individually drawn chamfer tiles are now represented by 8 static material/spatial batches (5×5 chunks). No logical tile, triangle, lighting feature or puzzle input is removed. Geometry is cached by board dimensions, and the app session owns the generated assets. `node --test board-finish.test.mjs tile-batches.test.mjs` verifies the selected tile geometry and all authored level layouts. Refer to `docs/commercial-game/render-performance-r02-2026-12-23.md` for native draw-call and paired timing evidence, visual parity, extra baked geometry bytes and limitations. The C portable content revision is 5; R4 still installs. Physical GPU/Windows/Steam performance remains unverified.
