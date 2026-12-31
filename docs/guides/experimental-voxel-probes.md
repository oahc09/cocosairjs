# Experimental static voxel probes — Code First

The WebGPU-only experimental API `createAirVoxelProbeBaker(app)` implements a bounded, progressive first-hit radiance bake. It reuses the D12 ray-DDA/L2 SH basis and Cocos AIR's native WebGPU device. It accepts an authored static unit-voxel grid, occupancy and **linear outgoing radiance** per occupied voxel, a regular probe grid, and optional fixed sampling directions. It does not yet solve changing direct illumination, voxelize arbitrary mesh geometry, transport transparent radiance or perform secondary bounces. Rebuild explicitly on changed source geometry/radiance. It has no WebGL2 analogue that silently pretends to be equivalent.

```ts
const bake = await createAirVoxelProbeBaker(app);
const detach = bake.attachMaterial(renderer.getMaterialInstance(0)!, 1);
await bake.start({
    size: [3, 3, 3],
    solid: new Uint8Array(27),
    radiance: new Float32Array(81),
    sky: [0.2, 0.4, 0.6],
    probeSize: [2, 1, 1],
    probeOrigin: [0.5, 1.5, 1.5],
    probeStep: [1, 1, 1],
    worldOrigin: [-1, -1.5, -1.5],
    samples: 128,
});
while (!bake.progress.ready) {
    // In an interactive app, budget one such awaited batch per update, rather than
    // running the entire loop on one frame.
    await bake.advance(1);
}
// On discontinuous scene/lighting change:
bake.invalidate(); // immediately unbinds and disables old generation
// On shutdown:
detach();
bake.dispose();
```

The material must be a live, opaque `air-gltf-physical` **MaterialInstance** obtained from its mesh renderer, not an asset returned directly by `GLTFLoader.materials`. The ordinary asset's shader-recompile method is a no-op, so the public experiment explicitly rejects it. A material can opt into the physical loader variant using the existing `directGGXMultiscatter` option. The probe contribution replaces the existing ambient diffuse term inside its bounded probe-grid hull (one half-spacing padding per axis); does not double-add ambient, change specular reflections or light metals through diffuse. Outside the hull or when disabled/unready, the stock ambient term remains.

Each dispatch advances 1–64 probes, and each probe accumulates 9 RGB SH coefficients in FP32. The GPU-only coefficient storage is padded to sixteen RGBA32F texels per probe row (256-byte copy alignment); a same-device buffer-to-texture copy publishes the complete generation only after the final submitted batch. Shader sampling reconstructs trilinear probe weights and convolves cosine/π exactly once. There is no CPU readback in the runtime baker; independent test-only readback and native shading diagnostics verify the results. Invalid or canceled jobs cannot publish old textures. Wait for in-flight work to settle before starting a new generation; `invalidate()` may be called to cancel the pending one. Session health loss disposes the owned resources.

Current technical evidence is in `ai/ledgers/upstream-2026-12-31/ex11/`. Actual original-cloud software WebGPU probe rays/coefficients, packed-texture reads, independent SH values, and real PBR pixels are measured. These compact authored tests do not imply physical GPU timing, complete original Sunlit Water Laboratory, TAAU, native UI scale separation, dynamic light transport or complete G07 acceptance.
