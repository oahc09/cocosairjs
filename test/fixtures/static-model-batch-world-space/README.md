# Static batch destination space

A static batch must draw the same two triangles at the same world positions before and after replacing the two source renderers. The source collection root is not necessarily the node that renders the batch.

![Unbatched, old batch, fixed batch](world-space-comparison.png)

## Reproduce

1. From the repository root, run `npm ci`, `npm run build`, then serve the repository over HTTP.
2. Open `/test/fixtures/static-model-batch-world-space/index.html?root=distinct` in a WebGL2 browser. Wait for both orange triangles and capture the 128 × 128 canvas.
3. Call `window.applyStaticBatch()` once in DevTools. After the next draw, capture the canvas again. The triangles should not move. Reload to reset. Repeat with `?root=equal` and `?root=nested`. Inspect `window.batchWorld.draws` for actual WebGL draws.
4. Run `npx jest --runInBand test/smoke/static-model-batch-world-space.test.ts` for a geometry-level check over all six indexed vertices, including a rotated/scaled parent and a rotated source child.

The orthographic camera covers two world units across 128 pixels. In the distinct case, the source root is at **+0.125**, the destination at **−0.25**. The nested case builds the same destination world transform from a **+0.25** parent and a **−0.5** child. The old batch therefore moves both triangles by **−0.375 world units = −24 pixels**. Rebasing with the inverse **destination** world transform prevents this extra translation. The equal-world control uses separate nodes at +0.125.

The 252-vertex first mesh has only three referenced vertices. After merging, `[10,11,12,252,253,254]` stays below the restart marker for 8-bit WebGL2 indices. This isolates transform preservation from the unrelated index-width boundary.

See [measured WebGL2 receipts](webgl2-receipt.json) for image hashes, pixel counts, draw types, build settings and SDK hashes. This is a Chromium software-GPU test of static geometry with invertible transforms. It does not certify other rendering backends, physical GPU hardware, or singular/sheared transforms.
