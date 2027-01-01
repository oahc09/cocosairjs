# CocosAirJS Commercial CLI (internal T01 candidate)

Separate offline npm tooling; it is not a default engine dependency or commercial-release approval. The legacy command remains pinned to R12. A current SDK instead requires an explicit release manifest and a separately reviewed digest; there is no version lookup or automatic fallback. Node 22+, npm, the local R12 consumer tarball, a WebGL2 browser; Windows cross-staging additionally requires the exact official Electron 45.8.2 win32-x64 ZIP and unzip. No engine checkout is required.

In an empty directory with the two local tarballs:

```sh
npm install --offline --ignore-scripts --no-audit --no-fund ./cocosair-commercial-cli-1.0.0.tgz
./node_modules/.bin/air-commercial init my-game ./CocosAirJS-SDK-R12-1.0.0-Consumer.tgz
cd my-game
npm install --offline --ignore-scripts --no-audit --no-fund
npm test
cd ..
./node_modules/.bin/air-commercial doctor my-game
./node_modules/.bin/air-commercial build my-game web-build
./node_modules/.bin/air-commercial serve web-build 4180
```

Open http://127.0.0.1:4180/ in a WebGL2 browser. Right arrow or Right button collects crystals; left backtracks; three crystals complete the trail. Reload or reopen at the same origin to restore progress. Restart explicitly clears progress. Use the equivalent .cmd executable on Windows. The generated project contains the actual local SDK archive to preserve offline install reproducibility. The output has an immutable resource manifest, fixed SDK provenance, and SDK notices. Missing prerequisites and hash mismatches fail nonzero, and output creation is atomic for single-writer use.

Optional static Windows packaging (Linux with unzip):

```sh
./node_modules/.bin/air-commercial windows web-build ./electron-v45.8.2-win32-x64.zip win-build
```

Launch CrystalTrail.exe on an approved Windows x64 test machine. Cross-staging is not proof of Windows execution, hardware acceleration, commercial SDK license closure or Steam acceptance. The app has a sandboxed renderer, manifest-only custom protocol and no Node bridge. LocalStorage is an illustrative same-origin save, not the production save-slot durability adapter. No rights clearance to distribute this internal test artifact.

### Consume a current candidate

Add `--release /path/to/sdk-release.json <reviewed-manifest-sha256>` to **each** `init`, `doctor`, `test`, `build`, `verify`, `profile`, `serve` or `windows` invocation above. Supply the actual release SDK tarball to `init`. The same explicit choice follows the app through installation, build and execution; omitting the option retains the pinned historical R12 behavior. `doctor` verifies installed members including declarations, license notices and decoder bytes, not only the root bundle. The SHA must come from a trusted handoff independent of the files being checked. A hash is not a publisher signature or rights sign-off.

`test <project>` runs its real Node rules test process. `verify <output>` reads back each mounted file and binds the build receipt to the exact reviewed release (not just its engine JS). `profile <output>` emits JSON for package bytes, largest asset and local read/hash time; it is not GPU or gameplay profiling. Rebuild older unpinned current-candidate outputs before serving; the legacy R12 contract remains supported.

### Cross-stage the three packaged games and prepare Steam templates (offline)

Given an installed product folder produced by the SDK packer, an independently reviewed SDK manifest pin, and the official pinned Electron Windows x64 ZIP:

```sh
air-commercial windows-game rune-expedition-installed electron-v45.8.2-win32-x64.zip rune-win --release sdk-release.json "$SDK_PIN"
# Independently retain the emitted stage receipt hash alongside version provenance.
air-commercial steam-prepare rune-win "$STAGE_PIN" rune-steam-template --release sdk-release.json "$SDK_PIN"
air-commercial steam-verify rune-win "$STAGE_PIN" rune-steam-template --release sdk-release.json "$SDK_PIN"
```

The installed Rune Expedition, Star Tide Defense and Refraction Sanctum payloads use the same desktop adapter with distinct product names (and therefore separate user-data locations). Run the commands on each separately. The two placeholder VDF files and launch/depot plan must be in a sibling directory, never mixed into shipped content. Every file is read back, including the native runtime, host modules, actual game resources and bundled notices. These commands neither contact Steam nor create upload-ready configuration. Windows execution, native save recovery, actual GPU/controller, rights, Steamworks and the private branch install/update/rollback are **not verified** by cross-packaging.

### Add assets to a generated game

Place your extra files under `assets/` and declare them in the generated `air-assets.json`:

```json
{
  "schema": "air-project-assets-v1",
  "assets": [
    { "id": "assets/theme.css", "dependencies": ["assets/icon.png"] },
    { "id": "assets/icon.png", "dependencies": [] }
  ]
}
```

Use ordinary relative imports and URLs in your game. The builder includes explicitly declared files and their content hashes in stable order. Missing files, unsupported extensions and invalid dependency declarations fail during `doctor` and `build`; the existing immutable resource mount verifies the resulting bytes. The list is a packaging contract, not an automatic parser of arbitrary JavaScript/CSS imports; declare all files used. Entry points remain `index.html`, `game.mjs`, and `rules.mjs`. Older projects without the optional inventory use their original entry points. Existing file/bundle limits apply; this does not add new file format decoders or certify GPU/Windows execution.

The resource mount serves `.atlas` and `.fnt` as text, `.gltf` as `model/gltf+json`, and `.ktx2` as `image/ktx2`. Declare companion pages/buffers and decoder files when needed. File delivery is not evidence that a third-party decoder can execute under the desktop/Web host policy. The current reviewed Basis JS distribution attempts dynamic JavaScript evaluation and is rejected by the existing strict policy. Decoder integration requires a reviewed upstream distribution built for that policy; the host policy is unchanged.
