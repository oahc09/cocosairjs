# Veil: two-sided textile and depth witness

Case: Codevember 2026, Day 25 (Veil). This is a native CocosAirJS WebGL2 control for two folded,
translucent patches, not a face rig, cloth solver, original-work comparison, or generic order-independent
transparency. The demonstration uses existing engine APIs only.

- Split a fold into non-intersecting batches with consistent projected depth. Use the unlit alpha-blend
  technique with no cull, depth testing enabled and depth writes disabled. Use the same state on both
  windings. Keep opaque occluders in the opaque pass. Do **not** use material priority as a substitute
  for per-pixel order for arbitrary/intersecting folds.
- The near patch uses a procedural opacity map: identical RGB and reduced alpha in a circular
  aperture over the emissive eye witness. No eye assets or face capture.
- The baseline separately proves visible front and rear patches, premultiplied contributions
  implied by ordinary source-over composition (using captured single-patch controls), the expected
  alpha interpolation over the eye, and exact preservation of an opaque object nearer the camera.
- Pipeline breakages (back-face culling, wrong sort priority, too-dense opacity map, disabling depth
  test) each fail the same oracle with a different cause. Restoring pipeline and texture settings
  restores identical pixels. Release is idempotent; all owned meshes, materials and the mask
  are invalid afterward.

## Reproduce

Requires the source-bound engine module from main `e29c73f82f606a27a06eaeb99dcd609839774f9b`,
SHA-256 `56cae0a9c44205552f0113699840770c24ec77740233ae7f5ac197e110890e29`,
Playwright, pngjs, and Chromium. The harness checks the module bytes on disk and in the browser
response, then captures its real canvas. It does not fetch the original website.

```sh
VEIL_CHROMIUM=/path/to/chrome-headless-shell \
VEIL_AIR_BUNDLE=/path/to/build/cocosair.module.js \
VEIL_OUT=/tmp/veil-report.json \
node fixtures/verify.cjs
```

The two browser profiles are desktop DPR 1 and narrow DPR 2 with touch emulation. This is
software GPU evidence; no physical-device, performance, camera interaction, or exact source visual
acceptance is claimed. For an actual Veil case, use the method locally around the eyes and on
depth-coherent fold batches; crossings or arbitrary deformation need their own ordering evidence.
