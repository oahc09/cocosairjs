# Game asset manifest and loose-file partitions

This opt-in tool provides stable game-defined asset IDs, portable relative
paths, dependency ordering, byte identity, and declared license metadata. It
does not replace AssetBank, the existing glTF loader, or engine reference
counting. It does not pack archive payloads, transform formats, authenticate a
manifest, or prove an asset has been decoded.

Create a local config describing every asset (including glTF sidecars,
textures, fonts and audio):

```json
{
  "version": 1,
  "assets": [
    {"id": "title-font", "path": "fonts/title.png", "pack": "ui", "dependencies": [], "license": "project-owned"},
    {"id": "title-layout", "path": "screens/title.json", "pack": "ui", "dependencies": ["title-font"], "license": "project-owned"}
  ]
}
```

`license` is a required declaration, not a legal audit. Stable IDs and pack
names use portable ASCII, and packs use lowercase; nested relative file paths
are allowed, but traversal, case collisions, absolute URLs, Windows reserved
names, and files escaping the asset root are rejected.

```bash
node tools/build/game-asset-manifest.cjs asset-config.json public/assets build/game-assets
```

The tool streams local bytes into SHA-256, writes canonical `manifest.json`,
one `pack-<name>.json` metadata file per pack, and `packages.json` containing
the hash and size of each pack manifest plus the uncompressed sum of listed
asset bytes. Unchanged files are not rewritten. A clean release staging
directory is recommended; obsolete pack files are not automatically deleted.
The reported payload size is a potential loose-file transfer cost, not
compressed archive size or measured Steam download size. A manifest is not
an atomic multi-file release: publish a versioned complete staging directory.

```ts
const manifest = createAirGameManifest(parsedManifest);
for (const asset of manifest.order(['title-layout'])) {
    // Use a trusted, pinned local deployment base and check HTTP success.
    const response = await fetch(new URL(asset.path, trustedAssetBase));
    if (!response.ok) throw new Error(asset.id + ': ' + response.status);
    const checkedBytes = await manifest.verify(asset.id, new Uint8Array(await response.arrayBuffer()));
    // checkedBytes (rather than a second fetch) is the verified byte view.
    // Decoder/AssetBank integration and retain/release are separate responsibilities.
}
```

The validator checks all references and cycles at construction. Order is
deterministic and dependency-first. Use `cacheKey(id)` for raw byte caches,
and verify the bytes retrieved from storage or network; don't rely on path
or a previous successful verification. Verify needs Web Crypto in a secure
context, fails visibly on mismatch, and returns an independent exact-size
copy. It is intended for bounded asset files, not huge unbounded streams.
Use the engine's original decoded asset lifetime APIs. Hash checking
establishes integrity against a trusted manifest, not source authenticity or
decoder correctness; callers must set trusted manifest provenance and review
licenses separately.
