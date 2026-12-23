# Star Tide Defense · CocosAirJS W4 benchmark
Original 2D survivor game, using the exact R12 CocosAirJS native WebGL2 scene, Graphics, Labels and Buttons. Browser inputs are actual trusted input events, no DOM substitute renderer.

## Run
Install the pinned R12 tarball as cocosair via npm. From repo root compile the actual rules:
```
node node_modules/typescript/bin/tsc --strict --target es2020 --module es2020 --outDir examples/star-tide-defense/rules tools/recipes/star-tide-defense.ts
node node_modules/typescript/bin/tsc --strict --target es2020 --module commonjs --outDir examples/star-tide-defense/priority-check tools/recipes/star-tide-defense.ts
```
The Node test output folder requires package.json with {"type":"commonjs"}; do not use the browser ESM package context for its CJS oracle. Start `node serve.cjs` in example folder. Move via WASD/arrows or actual pointer drag, dash via Space; gameplay pauses for three-choice upgrades, Escape menu and settings.
- `CHROME=... node native-integrated-verify.cjs` actual native movement, combat, pause, quality settings/restart.
- `CHROME=... node upgrade-save-verify.cjs` actual movement toward collected crystals, upgrade freeze/choice, persistent Chromium normal close and reopen, authentic resume without storage injection.
- `CHROME=... node stress-verify.cjs` explicitly separate render pressure fixture (not a campaign), native shared Graphics renderer. 500 enemies, 300 shots and 1000 spark primitives in viewport at 1280x720, high/low detail preserve counts; sizes sampled from real RAF and CPU drawing cost—not hardware or physical GPU acceptance.
- CJS deterministic 30Hz rules full same-policy R2 won 36000 ticks (20 simulated minutes), 2298 kills, all 3 bosses, 34 upgrades. Actual human playtime and full real-time browser campaign still unverified. Prior 23-minute baseline saved separately.
- Versioned checksummed full state with bounded pools, checksum validation, ordinary-profile restore, settings separate; checksum is corruption detection, not anti-cheat. Current save schema not a release compatibility guarantee.

## Actual serial renderer and restart receipts
Latest empty-path guard prevents application-side Graphics fill of an existing boundary path when no drops/group primitives exist. Prior yellow-background images retained as failure receipts. Same 1280x720 explicit fixture, actual software WebGL2, 500/300/1000 primitives:
- High 71 sampled frames: mean 52.35ms, p95 116.7ms; draw CPU mean 18.45ms.
- Low 70 frames: mean 64.05ms, p95 133.3ms; draw CPU mean 6.20ms. CPU drawing cheaper, frame timing not faster, both below 60 FPS on cloud SwiftShader; physical-hardware measurement pending.
- Latest normal gameplay screenshot dark background corrected, native smoke through restart passed 4849 draw calls with zero errors.
- 20 consecutive native restarts using actual pause and restart button input, stable 2 UI root children / 12 screen nodes, zero errors. This does not prove no GPU memory leaks.
- Actual movement collected XP, frozen upgrade screen selected Frost Star at tick 555; normal close/reopen same profile restored tick 556 and advanced to tick 576, no injection. This receipt is from the pre-shared-renderer candidate and uses identical rules/save functions. Latest shared-renderer full gameplay save recheck pending.

## Optional R05 navigation training

Open `/navigation.html` from the same local example server. This is a separate, actual CocosAirJS WebGL2 training scenario; no change to the verified campaign's enemy behavior, balance, or saved progression. The native canvas displays the 48 pursuers (or 500-pressure mode), real navigation field, movable gate and target. OPEN/CLOSE GATE updates a shared shortest-path field; occupied-door closure is rejected atomically. BLOCK TARGET places the goal inside an obstacle, stopping unreachable agents. RUN uses fixed 30 Hz steps; STEP 30 advances a controlled batch while paused. RESET 48 clears only the training session. CLOSE DRILL performs actual application release. A* handles individual routes, a shared reverse BFS handles homogeneous crowds, spatial occupancy + swept-circle checks avoid local collisions. This is conservative 2D grid navigation, not a general navmesh, arbitrary-shape solver or crowd liveness guarantee.

`node --test tools/verify/grid-navigation.test.cjs` checks deterministic routes, swept clearance, thin wall, atomic dynamic obstacle placement and 500-agent pressure against independent geometric calculations. Build the ESM recipe with `node node_modules/typescript/bin/tsc -p tools/recipes/grid-navigation.tsconfig.json`. From the example directory, `CHROME=/absolute/path/to/pinned/chrome node navigation-verify.cjs` runs the actual standalone native pointer/WebGL2 drill, records the 48/500-agent traces, checks every stepped segment against independent geometry, samples the 500-agent live frame timing, and verifies release. The main campaign uses unchanged rule files and unchanged save schema.

## Integrated SDK candidate (2026-12-23)
Install the verified R12 consumer using `npm run commercial:install -- <verified-tarball>` at repository root. The current standalone campaign preserves the prior native rules, world renderer, audio recovery, menu/input and durable save contract. `navigation.html` is separate optional obstacle/crowd training; `navigation-verify.cjs` uses the real native renderer and independently audits moves. Software cloud FPS is not a target hardware performance pass. Use the master task status for current acceptance boundaries.
