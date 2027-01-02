# Opt-in Gaussian glow and dynamic isosurface (engineering pilots)

These are additive Code First APIs. The existing multiscale HDR Bloom, legacy
single-pass Bloom, texture/camera defaults and static mesh APIs remain available.
This document is an implementation guide, not a release/physical-GPU acceptance.

## Linear Gaussian glow

Use the existing WebGL2 forward HDR handle; do not attach a second competing output
capture to the camera. The default path without `gaussianGlow` is unchanged.

```ts
const glow = createAirPostProcess(camera, {
    bloom: { enabled: true, threshold: 1, intensity: 0.6 },
    gaussianGlow: {
        sigma: 4,
        radius: 10,
        mode: 'paired',
        // Optional conservative complete set, refreshed on camera end.
        bounds: () => {
            const bound = emitterRenderer.model?.worldBounds;
            return bound ? [{ center: bound.center, halfExtents: bound.halfExtents, opaque: true }] : null;
        },
    },
});
```

The bound declaration above is only valid if the renderer accounts for **all**
threshold-contributing radiance (including any emission in the background and other
objects). Return `null` when that cannot be established; translucent/composite
objects must mark `opaque: false`. Do not approximate an emissive contribution
with an unrelated renderer's AABB. Both projection clipping and multi-window,
sub-view, scaled output and lens-flare contexts conservatively choose full coverage.
Sparse mode clears all three scratch attachments before restricting draw fragments,
so movement/removal does not leave stale glow. The final tone mapping remains
full-screen; outside the proven support it never needs a glow sample.

For sampler-linear, unit-spacing, clamp-edge convolution, adjacent weights combine
into their sum at a weighted offset. Radius 10 (sigma 4) gives 21→11 shader fetch
sites per axis; radius 22 (sigma 10) gives 45→23. The exact reference mode and
non-unit, nonfilterable, zero-weight or special-boundary kernel planning never pair
ineligible samples. This is not a rewrite of the default pyramid: the prefilter is
linear premultiplied RGBA, the two convolution passes preserve that representation,
and the output preserves the original source alpha and performs display encoding
once. The capture must obey the documented linear/premultiplied input contract.
Gaussian kernel settings are creation-time; existing exposure, Bloom threshold,
intensity and enable state may be updated with `setOptions`. Dispose the handle
before recreating it with a new kernel.

`readGaussianGlow()` is a readback of the last actual Gaussian attachment; it
rejects before a rendered frame, after settings/disable or when no Gaussian is
active. `info.gaussianGlow` reports actual kernel fetch sites and shaded pixel
coverage; this excludes clears and the unavoidably full tone-map output and is not
GPU execution time.

## Native dynamic isosurface

```ts
const meshRenderer = node.addComponent(MeshRenderer);
meshRenderer.setSharedMaterial(yourMaterial, 0);
const surface = new AirMarchingMesh(meshRenderer, { resolution: 64 });
const field = new Float32Array(64 ** 3);
// Fill field in x-fastest, then y, then z order, on [-1, 1]^3.
// Values greater than the threshold are inside; interpolate on cube edges.
const report = surface.update(field, 0);
// report.geometry views are borrowed until the next extraction.
surface.dispose();
```

`AirMarchingCubes` is the CPU extractor alone. The indexed path visits only active
mixed-sign cells using packed two-plane occupancy; shared x/y/z edges, exact-threshold
corners and normal evaluations use rolling two-plane caches, not full 3D caches.
A scalar sample exactly equal to the threshold is outside. Shared saddle faces use
the same canonical order and bilinear determinant (with a deterministic tie);
interior ambiguity keeps separate face-contour loops. Fan triangulation follows
those loops and rejects zero-area triangles. This explicitly does **not** claim a
fully topological MC33 implementation, sealed domain boundaries, or GPU computation.
Gradient normals use central/one-sided samples and finite unit fallback.

The native adapter owns its unique dynamic Mesh, reserved buffers and renderer
binding. Do not write raw GPU buffers, share/replace the renderer's mesh or reuse the
owner across a lost device. Use the same original scalar-field recipe to rebuild
after a controlled recovery. Repeated geometry writes no data bytes. New live ranges
must upload even if their initial values are zero. Dirty spans are grouped by changed complete vertex elements and four-byte-aligned triangle-index groups, preserving unchanged neighbouring groups and avoiding one driver call per scalar. Aligned dirty spans preserve the
ordinary Mesh draw counts, bounds and geometry-commit event. An odd uint16 tail uses
the existing implicit native padding; reference to index 65535 (the WebGL2 restart
sentinel) uses 32-bit backing. Resize re-extracts then replaces the owned allocation;
on failure the old native mesh is retained. Empty fields draw zero indices.

`upload.bytes` describes bytes passed to native GFX update calls, not measured bus
traffic. `paddedBytes` is the four-byte alignment budget; `allocationBytes` describes
reserved logical vertex/index storage, separately from engine/device allocations.
The dense CPU reference is a new equivalent triangle-soup path for measurement,
not a claim that an older CocosAirJS implementation existed.

## Reproduce engineering evidence

After building a fixed SDK in the authorized environment, use the same source tree:

```sh
node tools/verify/upstream-marching-cubes-cpu.cjs
CHROME_BIN=/path/to/chromium AIR_SDK_DIR=/path/to/fixed-build node tools/verify/upstream-gaussian-glow.cjs
CHROME_BIN=/path/to/chromium AIR_SDK_DIR=/path/to/fixed-build node tools/verify/upstream-marching-cubes-native.cjs
```

The native probes use authored shader patterns and authored ten metaballs with a
bounded ground component, not external media. They compare a dense/unconsolidated
reference with actual engine behavior, keep the software adapter and physical GPU
results separate, and write no canonical Golden or release evidence. The full
taskbook still requires business Examples, independent signoff, device qualification,
and all other work packages.
