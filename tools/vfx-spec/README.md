# AirVfxSpec P1: thin authoring contract

AirVfxSpec is an optional source-tool format, not a runtime/package API. It describes finite, named VFX layers and produces native AIR scalar tracks and particle configuration. No Maneki/Godot import, extra frame scheduler, project-file interpreter or shader compiler is introduced.

## Author and validate

1. Write a layer with a role (core, accent, ambient, contact). Use logical scalar target IDs for motion, or choose the native CPU/GPU particle backend deliberately. Define bounded counts and lifetimes.
2. Run **node tools/vfx-spec/cli.mjs tools/vfx-spec/examples/halo.json** or swap in **splash-tail.json**. The command returns a JSON report and exits 1 for malformed specifications or budget failures.
3. The same capability table drives the validator and the [generated field handbook](../../skills/cocosair-rendering/references/air-vfx-spec-fields.md). Regenerate with **node tools/vfx-spec/cli.mjs --fields**, and run **node --test tools/vfx-spec/spec.test.mjs** to catch handbook drift and validation regressions.
4. Review the resulting timing and actual frames using the [P0 procedure](../../skills/cocosair-rendering/references/vfx-visual-review.md). Structural validation does not prove visual quality or a frame-time budget.

## Native mapping

- **Motion:** each pair of keys becomes a named segment for **createAirMotionTimeline**. After the app runs its scene, supply a Map of trusted native channels (for example **bindAirMotionNode**, **bindAirMotionOpacity**, or **bindAirMotionUniform**) and use the existing scene driver. Unbound targets or aliasing the same channel are refused. The final key holds until the authored end. Values use the host channel's units, so material and opacity semantics remain host-owned.
- **Particles:** explicit native **createAirParticleSystem** backend, capacity, rate, size, speed and lifetime. The optional CPU trail goes to the native trail module. GPU+trail is invalid and a rejected or mismatched GPU backend never falls back to CPU. Duration is the emission window; live particles/trails can extend beyond it.
- **Host control:** call **attachAirVfxSpec(C, spec, { scene, session, channels, materials })** with the active scene and session. The handle offers restart, pause, resume, seekMotion and dispose. Motion seek samples only scalar tracks; it does not generate old particle history. Disposal detaches the driver and retires owned emitter nodes; it neither reverts host channels nor destroys host-owned materials. The session retires the adapter on generation change. Host reduction, collision contact and scheduling remain host policy.
- **Seed:** the specified seed and layer ID give a reproducible authored emitter X offset when requested. Native per-particle variation does not share that seed; do not claim byte-exact particle replay.
- **Effects:** run **checkAirVfxEffects(spec, compiledCatalog, preflightEffects)** in authoring/preparation with the existing **cocosair.js/shader-preflight** API. Only a passing preflight of the selected compiled JSON and technique 0 is accepted. Wire the same selected artifact to a host-owned native material using the [Effect JSON guide](../../docs/guides/shader-preflight.md). The runtime recipe receives the material map, not raw file locations or mutable preflight receipts; the host must preserve the compiled-artifact/material identity. Particle materials use the native emitter material slot; a motion material is attached by the host to the object underlying its logical channel. CPU preflight is not a GPU or render assertion.

Examples show the authored scalar halo profile and a native splash/trail accent. The latter is not the P0 rain contact detector; triggering a splash when a raindrop hits ground remains a host event. The browser example uses built-in materials, while the separate preflight test supplies a genuine compiled Effect JSON. Role-based restyling and stateful simulation import are out of scope.

## Run and verify

Build the current checkout using **npm run build** before serving. A previously checked-in browser bundle can lag current AIR source exports. From the repository root, start **python3 -m http.server 48951 --bind 127.0.0.1** and open **http://127.0.0.1:48951/tools/vfx-spec/examples/**. Replay, pause, resume and release are live controls.

- First build the standalone artifact using **node tools/build/shader-preflight.cjs**, then run **node --test tools/vfx-spec/spec.test.mjs tools/vfx-spec/effect-contract.mjs**. The effect test exercises the existing tool and a real compiled asset, including a missing shader negative.
- With Playwright, pngjs and Chromium available, run **node tools/vfx-spec/browser.cjs** against the running server (optional **AIR_VFX_SPEC_BASE** and **CHROMIUM_EXECUTABLE**). Set **AIR_VFX_SPEC_CASE** to desktop-cpu, desktop-gpu, touch-cpu or touch-gpu to isolate a browser profile. The GPU case is the native no-trail processor on WebGL 2, not WebGPU. Touch is emulation; software Chromium evidence is not a hardware performance or compatibility result.
