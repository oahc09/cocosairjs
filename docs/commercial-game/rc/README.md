# Commercial Game SDK v1.0 RC — evidence baseline (2026-12-26)

This is a starting point for release review, **not** v1.0 sign-off.
`capability-gap.json` maps the 32 original IDs to owners (engineering roles, not personal signatories), scope, test IDs, gates, prerequisites and pinned source references at `3abc8e384ddc57fec2d9e857153f67133ead9fd9`. G0 and all twelve release gates are separate records. The source table identifies paths by Git blob IDs, not installation or license approval. Historical ledger entries stay in [task-status.json](../task-status.json); even its two historical passes are **not** current candidate passes.

Run from the repository root with Node (no installed packages required):

```sh
node tools/commercial-sdk/rc/check-baseline.mjs
node --test tools/commercial-sdk/rc/check-baseline.test.mjs
```

Success means the mapping is internally consistent and the bytes of the historical ledger match the pinned snapshot. It does **not** check that a game built, a device ran, an SBOM was approved, or Steam installed anything. If updating the historical ledger later, keep its frozen bytes or refresh this baseline in a separately reviewed change. Do not loosen the verifier to silently accept a new ledger. Do not backfill PASS into this snapshot; record independent candidate evidence separately.

## What is still required

- RC01/02: clean checkout, complete test discovery and non-duplicated run, production build and independent CLI/tarball consumers on the same release build. RC tarball, runtime, declaration and manifest digests remain unassigned until produced.
- RC03/04/05: Windows offline launch of each real game, real GPU/driver measurements, actual input and audio, save/recovery and eight hours uninterrupted per game. Classifier fixtures and Linux software rendering do not establish hardware qualification.
- RC06/07: full playthroughs of Rune Expedition, Star Tide Defense and Refraction Sanctum; independent rights review based on actually shipped files.
- RC08/09: owner-authorized real Steam private branch install/update/rollback; separate physical Deck result and independent final review. No AppID, uploader credentials, public deployment or Valve approval implied.
- Freeze new budgets, devices and reviewer identities **before** collecting corresponding acceptance results. X01/X02 are later scope, never inferred as PASS.

Final release requires engineering **and** platform evidence plus review-ready store materials. See each gate's exact performance, duration, platform and gameplay conditions in the matrix. Do not substitute this structural check for one of those gates.

### RC01 execution on the candidate

The commercial RC01 workflow is an explicit milestone run from `main`, not a per-push or PR job. Its receipt binds the checkout to the event SHA. It builds the actual SDK (including npm package inputs and declarations) and Spark before running the inventory against those generated files. To retain the original Jest JSON locally, including on a failed suite, choose a **new absolute path** in a directory you control:

```sh
npm run verify:test-inventory -- --retain-jest="$PWD/rc01-jest.json" -- --maxWorkers=2
```

A missing report, existing destination, nonzero Jest exit, truncated JSON, or incomplete inventory is not accepted. Do not publish developer-machine raw logs without reviewing them for private paths. A green build prerequisite is not evidence that the full Examples campaign, physical GPU, Windows, Steam or independent release review passed.

### Prepare the current SDK and three isolated game candidates (RC02)

On a clean checkout of the chosen source revision, build the standard release outputs first (`npm run build:all`). For a one-shot, low-memory run set `AIR_BUILD_INCREMENTAL=0`: this disables keeping the default ESM Rollup cache, not features or source maps. Provide the actual path to npm's `npm-cli.js` on your machine.

```sh
node tools/commercial-sdk/rc/pack-sdk-release.mjs /output/sdk /absolute/path/to/npm-cli.js
# After review, obtain the printed 64-hex manifest SHA over a trusted independent channel.
npm run commercial:install -- --release /output/sdk/sdk-release.json "$PIN" /output/sdk/cocosair.js-1.0.0.tgz /output/games
npm run commercial:pack -- /output/pack --release /output/sdk/sdk-release.json "$PIN" /output/games
```

Each destination must be new. The packer compares real development/minified source bindings and source-map-stripped npm files, creates a real offline npm package, reads it back through a clean npm installation, and compares every recorded package member against source bytes. The manifest records engine source SHA, tool versions, dependency lock digest, raw package hash, and per-file sizes/hashes. Candidate `generatedAt` and build stamps are metadata; archive byte reproducibility across builds is a separate check. Preparing game consumers never overwrites the tracked R12 game manifests or lockfiles. Installed games and independently mounted packages do not establish playthrough, Windows or Steam acceptance.

### Audit installed Web packages without claiming distribution clearance

Run `node tools/commercial-sdk/rc/create-game-sbom.mjs /output/pack/rune-expedition-installed /output/sdk/sdk-release.json "$PIN" /new/rune.spdx.json` for each installed title. The SPDX 2.3 document covers every actual file, including manifests and shipped SDK notices. File identities use SHA-256 as well as the SPDX package verification code. Game assets are checked against BOTH package/install indexes; the engine and notice bytes are checked against the pinned SDK. An unlisted extra file, missing file, or byte mismatch is a failure. A newly emitted SPDX document has a unique namespace; compare file hashes for payload reproducibility. The package and files intentionally state `NOASSERTION` for license conclusions. This inventory does not include Windows/Steam components and is not rights clearance.

The installed CLI/browser test is `CHROME=/path/to/chrome node tools/commercial-sdk/rc/verify-installed-template.cjs /path/to/installed/cli/main.mjs /output/web /output/sdk/sdk-release.json "$PIN" /new/browser-receipt.json`. It plays and restarts Crystal Trail in a normally sandboxed Chromium using software WebGL2, checks persistence across a reload, and rejects external requests or page errors. It does not establish physical GPU or native Windows acceptance.

For pinned SDK and CLI npm archives, run `node tools/commercial-sdk/rc/create-npm-sbom.mjs sdk /path/sdk.tgz "$SDK_SHA" /absolute/npm-cli.js /new/sdk.spdx.json /path/sdk-release.json "$PIN"` or `... create-npm-sbom.mjs cli /path/cli.tgz "$CLI_SHA" /absolute/npm-cli.js /new/cli.spdx.json`. Both install only the reviewed bytes, offline with scripts disabled and an empty cache. An unexpected installed npm dependency is rejected rather than silently omitted; bundled components still require separate license review.

`node tools/commercial-sdk/rc/verify-installed-game-rules.mjs /output/pack /output/sdk/sdk-release.json "$PIN" /new/rules.json` plays 102 deterministic Rune campaigns using the shipped rules, validates all 18 packaged Refraction level payloads against authored and solver solutions, and runs a save/restore and identical-input continuation for all six Star Tide character/map combinations. It neither claims human playthrough nor uses simulated time as real elapsed product duration.
