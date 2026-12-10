# Bundle size: composition, compression, and slim variants

Measured 2026-12-10 against the default bundle at `6f03346` (v1.0.0).
Re-measure after any default-feature change; do not quote these numbers for
other builds.

## What a first load actually downloads

| Artifact                         |         Raw |     gzip -9 |  brotli -11 |
| -------------------------------- | ----------: | ----------: | ----------: |
| `build/cocosair.module.min.js`   | 5,944,515 B | 1,264,403 B |   882,440 B |
| `build/cocosair.module.js` (dev) | 9,443,394 B | 1,626,970 B | 1,139,325 B |

The minified bundle is the one to ship. Whether a user feels 5.94 MB or
0.88 MB is decided entirely by the host: serve it with brotli (preferred) or
gzip and a long-lived cache header. A CDN or static host without compression
is the single largest "engine loads slowly" cause and needs no code change.

## Where the bytes are

Composition below is by **source bytes of the 1,052 files in the minified
bundle's source map** (16.0 MB of source). It ranks contributors correctly but
is not a per-module minified/gzipped attribution; shader string literals in
particular compress far better than code.

| Source area                                                                    | Source bytes | Share |
| ------------------------------------------------------------------------------ | -----------: | ----: |
| `src/air/builtin` (embedded builtin effects + GLSL4)                           |    2,785,773 | 17.4% |
| `src/node_modules/@cocos` (box2d 971,913; dragonbones 702,848; cannon 453,943) |    2,129,161 | 13.3% |
| `src/cocos/rendering`                                                          |    1,215,940 |  7.6% |
| `src/cocos/core`                                                               |    1,146,596 |  7.1% |
| `src/cocos/2d`                                                                 |      851,833 |  5.3% |
| `src/cocos/gfx` (WebGL2 + WebGPU)                                              |      809,106 |  5.0% |
| `src/cocos/physics`                                                            |      605,868 |  3.8% |
| `src/cocos/asset`                                                              |      529,051 |  3.3% |
| `src/cocos/3d`                                                                 |      469,618 |  2.9% |
| `src/air/assets` (glTF)                                                        |      432,578 |  2.7% |
| `src/cocos/ui`                                                                 |      422,382 |  2.6% |
| everything else                                                                |      ~4.6 MB |  ~29% |

Two structural facts follow:

1. The largest single block is embedded builtin shader/effect data
   (`builtin-glsl4.ts` 1,552,762 B + `builtin-effects.ts` 1,203,891 B of
   source). It is string data, so brotli/gzip already shrink it hard; moving
   it to a lazily fetched asset would trade first-frame correctness (builtin
   materials must exist before the first scene) for a separate request and a
   new failure mode. Not done.
2. The default feature set deliberately ships things many small apps never
   call: dragon-bones, spine 3.8 + 4.2, cannon (alongside builtin physics),
   box2d, profiler, video, webview, tiled-map, particle-2d. Removing any of
   them from the **default** bundle changes the published API surface and is
   an owner decision, not a bug fix.

## Slim variant recipe (opt-in, today)

Apps that only need the code-first 2D/3D core can already build a variant
with a reduced feature set. Variant builds do not touch the default release
artifacts or their evidence:

```bash
AIR_FEATURES=air,base,worker,worker-pool,webassembly,gfx-webgl2,gfx-empty,3d,animation,primitive,tween,legacy-pipeline,2d,ui \
AIR_OUT_DIR=/tmp/cocosair-slim \
node tools/build/build.cjs --min
```

Measured 2026-12-10: that variant builds and runs the code-first
Canvas/Button/MeshRenderer smoke scene, at 5,805,194 B raw / 1,233,139 B
gzip / 858,104 B brotli — only ~2.4% smaller than default. The `air` entry
still pulls most of the engine graph, so feature trimming alone is not a
real slimming path today; treat the recipe as a correctness-preserving
starting point, not a size solution. A materially smaller bundle needs
entry-level splitting (see "Not done" below).

Drop `gfx-webgpu`, `custom-pipeline(-post-process)`, `profiler`, `video`,
`webview`, `particle-2d`, `tiled-map`, `spine-3.8`, `spine-4.2`,
`dragon-bones`, `physics-2d-framework`, `physics-2d-box2d`,
`physics-builtin`, and `physics-cannon` only if the app truly never uses
them — a missing feature surfaces as a missing export/component at runtime,
not a build error. Verify the variant with the app's own smoke path before
shipping it, and record the exact feature list with the artifact.

## Not done, and why

- **No default-bundle slimming in this change.** It would remove published
  API surface (spine/dragon-bones/cannon are documented, tested features)
  and invalidate the frozen example/benchmark evidence. That is a product
  decision with a migration note, not a pain-point fix.
- **No lazy builtin-shader asset.** See above; revisit only with a
  first-frame loading contract and failure diagnostics for the extra fetch.
- **No code splitting of the main entry.** The single-entry contract
  (`createAirApp` admission before globals/PAL binding) is load-bearing for
  startup correctness; splitting needs its own design and evidence round.
