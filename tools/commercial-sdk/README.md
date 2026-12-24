# Commercial SDK host contract preflight (W1 / G03)

This isolated Node/browser prototype exercises D03/D05 and G03 from CocosAirJS Commercial Game SDK v1.0. It does not enter the default Web package, introduce desktop dependencies, expose arbitrary Node commands, or ship a Steam integration.

## What this verifies

- Immutable, explicit asset manifest; SHA-256 and byte-size match; no symlinks, path escape, Windows reserved IDs or case aliases. GET/HEAD only; strict target, host/origin and same-origin policy. This memory-backed fixture is deliberately bounded (32 MiB/file, 128 MiB/total); a large-title streaming implementation would need an equivalent production security review. Package root must be trusted and immutable at mount time (no multiwriter path-race claim).
- Fixed typed host dispatcher (load/save, allowed slot IDs) bound to transport identity rather than payload. Same neutral game progress logic via Node filesystem and browser localStorage ports. Real Electron/NW.js/WebView2 sender binding and remote top-level navigation policies still need the actual shell.
- Save generations have hashes, backup fallback, future-version and corrupt-both fail-closed behavior, explicit v1→v2 migration, POSIX write/flush/rename and directory sync. Single trusted writer only; no concurrent writers, Windows power-loss or real disk exhaustion claim. Fault tests run in disposable directories and terminate only their own fixture child processes.

## Reproduction

From repository root:

    node --test tools/commercial-sdk/*.test.mjs
    # Use the previously validated installed npm SDK bundle and its packaged Draco Wasm.
    # CHROME must be the actual Chromium executable; PLAYWRIGHT_MODULE is the existing
    # installed Playwright ESM path. The starter path is the source main.mjs.
    node tools/commercial-sdk/browser-host-contract-witness.mjs <installed-bundle.js> <draco_decoder.wasm> <starter-main.mjs>

## Cloud preflight evidence

Using internal installed default SDK build #312 (bundle SHA-256 937b6f31724153574508fd4feb37260072e02a631ac2b8af8aaf94a4839a5ad7, package SHA-256 3e80f2284291bad050d573cd82ce0524794281cad39bfbc3d9244ed23a362450):

- 11 Node test groups passed, including actual SIGKILL at five commit stages and four injected ENOSPC-stage faults; valid generations recover, damaged/future saves are not auto-overwritten.
- Chromium 142 (SwiftShader) real installed SDK blue scene, 6 malformed/unauthorized HTTP routes denied, same-origin worker streamed the packaged Draco Wasm into WebAssembly.compileStreaming (149 exports, 7 imports), CSP blocked external fetch. Same gameplay rewards 42/102/113 across Node and actual browser, browser reload recovered revision 3 / 113 points and deliberate damaged current recovered revision 2 / 102 points. SDK rendered expected pixels after negative requests. No page errors, external requests observed: 0.
- This is not actual Draco decoding in this witness, a production IPC transport, Windows shell/GPU validation, full game release, real storage power-loss or Steam install/approval. Earlier G0 and Windows/Steam gates remain open. No upload, deployment, or credentials.

## Electron and Windows x64 staging

The separate fixture uses Electron 45.8.2 (Chromium 156); the official Linux and Windows release ZIPs are pinned at SHA-256 fac4e412c83c71d4fe78c098aba46486db84e76e7511bce28dfe914ee2c737a3 and 995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3 respectively. Download and verify the binaries separately. No Electron binary is checked into source. The local fixture uses a standard secure custom protocol, no CSP bypass, a sandboxed isolated renderer, restricted preload API, sender frame identity and navigation/window block. See official Electron security documentation (https://www.electronjs.org/docs/latest/tutorial/security/) and protocol API (https://www.electronjs.org/docs/latest/api/protocol/).

    node tools/commercial-sdk/prepare-electron-fixture.mjs <new-app-dir> <installed-bundle.js> <draco.wasm> <starter-main.mjs>
    # Headless Linux only: Chromium Ozone defaults to 1x1, explicitly set a test display.
    AIR_HOST_WITNESS_DATA=<new-isolated-profile> <electron-linux> --ozone-platform=headless --ozone-override-screen-size=800,600 --headless --use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader <app-dir>
    # Close the host process, run the same fixture/profile again; it detects existing save and runs restore.
    node tools/commercial-sdk/stage-windows.mjs <verified-extracted-electron-win32-x64> <app-dir> <installed-sdk-package-dir> <new-output-dir>

Actual Linux Electron test: 640x480 real framebuffer, true sandboxed+context-isolated preload, no renderer Node/process exposure, new untrusted window IPC denied, remote window and navigation blocked, same native host rewards plus worker Wasm, fresh host process restore revision 3, 113 points. Software GPU; DBus/audio service unavailable in this cloud. Actual Windows hardware checks reject known software or unreported GPU; no Windows launch yet. Unsupported Windows directory flush has a separate false durability receipt, not a physical power-loss pass. Linux test suite now 12/12. Windows cross-stage produces an internal PE32+ x64 test executable and manifest with explicit unresolved-owner-AppID/DepotID templates. Do not use as production Steam build. Add actual Windows platform result, full test inventory, third-party license closure, real playable game, release gates and Steam authorized test branch before sign-off.

## Integrated commercial candidate (R12 / three game packages)

This is an internal **source candidate**, not a deployed storefront or production Steam/Windows release. It uses an explicitly supplied verified R12 consumer tarball, never a package from an unrelated npm registry account. From the repository root with project npm dependencies installed:

```sh
npm run commercial:install -- /path/to/CocosAirJS-SDK-R12-1.0.0-Consumer.tgz
node tools/commercial-sdk/verify-recipes.mjs output/commercial-sdk/rules-check
npm run commercial:pack -- output/commercial-sdk/portable
CHROME=/path/to/chrome-headless-shell node tools/commercial-sdk/game-content/verify-integrated-consumers.cjs output/commercial-sdk/portable output/commercial-sdk/smoke
node tools/commercial-sdk/game-host/prepare-rune-host.mjs examples/rune-expedition output/commercial-sdk/rune-host
```

Create `output/commercial-sdk` beforehand. The install command verifies tarball SHA-256 and each installed JS runtime, uses the lockfile with offline npm ci, and stores the supplied file under the ignored `.commercial-sdk/` depot. No SDK binary is committed. Content pack preparation is an all-or-nothing local output directory, with true manifest checks and separate verified installs. A/B/C each use `node serve.cjs` from their example directory for local play; they are standalone technical acceptance games, not additional public Gallery entries.

- Rune Expedition (rev3, 20 assets), Star Tide Defense (rev2, 16 assets), Refraction Sanctum (rev5, 33 assets). Rules compiled from the checked-in TypeScript source are byte-verified against the ESM consumer and separate CJS oracles. R3/R4/R5 content rules retain older revisions.
- Character action lab: `CHROME=/path/to/chrome OUT=output/commercial-sdk/action-lab node tools/commercial-sdk/verify-animation-action.cjs`. Navigation optional training: from `examples/star-tide-defense` run `CHROME=/path/to/chrome OUT=/path/to/new-output node navigation-verify.cjs`. R05 training does not replace original campaign or save.
- Focused Node tests: see `docs/commercial-game/integration-candidate-2026-12-23.md`. Full upstream source comparison, CI, physical hardware, Windows/Steam, rights and commercial release acceptance remain separate.

All screenshots, browser profiles, logs, raw evidence and portable package blobs go to ignored output folders or independently archived evidence, not the source PR.

## Standalone new project (T01)

The independent, locally packable CLI is under [cli/](cli/README.md). It creates a fresh teaching game from the pinned SDK tarball without the engine checkout; it is intentionally excluded from the default runtime package. See [T01 stage evidence](../../docs/commercial-game/standalone-cli-t01-2026-12-23.md). Actual Windows x64 execution and independent reviewer remain open.
