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
