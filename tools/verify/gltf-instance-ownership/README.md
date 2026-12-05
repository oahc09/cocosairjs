# glTF same-URL ownership regression

With a fresh development SDK and Chromium/Playwright available, run the following at the repository root:

```sh
npm run build
mkdir -p output
node tools/verify/gltf-instance-ownership/run.cjs --bundle=build/cocosair.module.js --out=output/gltf-instance-ownership
```

The output directory must not already exist. The probe checks source-bound SDK bytes and the bytes Chromium actually
loads. Set `AIR_EVIDENCE_BROWSER_EXECUTABLE` to an installed absolute Chromium executable and
`AIR_CI_SOFTWARE_GL=1` to run the maintained SwiftShader path on a GPU-less cloud runner. Playwright and pngjs must
be resolvable through the existing project or tooling environment. This uses the repository's pinned-runtime build.

The fixture makes two configured requests for one glTF URL. Distinct test-only request headers let the loopback
server pause both BIN responses separately; they are not alternate asset paths. Each fetch uses `no-store` so browser HTTP cache serialization cannot hide actual
overlap. A is cancelled with both
responses pending. The probe requires A's connection to close before delivering B's BIN, and separately checks
that B completes and the decoded texture is visible.

The successful GLTFAsset then supplies two live textured, animated instances with independent
`MaterialInstance` properties and animation states. Fixed-step rendering captures B's canvas region before and
after A-only material, transform and animation edits, then after A disposal and a deferred parent-asset
destroy. B's CPU state and pixel region must be unchanged across those operations. On a later positive time
step, B's motion must advance and its visible pixels move. Only after B is also disposed must the shared
assets become invalid.

A second run inside the same app loads the same URL twice to completion. C and D must own distinct parsed meshes,
materials, textures and animation clips. Destroying C must release its assets without changing D's state or pixels.
D must remain animated and release its resources when disposed, then the app must close. The evidence includes
both the original PNGs and hashes of the observed pixel regions.

This is one AIR app on Chromium WebGL2. It does not measure physical GPU memory, certify multi-device
renderers, or test the unconfigured native URL cache's request coalescing.
