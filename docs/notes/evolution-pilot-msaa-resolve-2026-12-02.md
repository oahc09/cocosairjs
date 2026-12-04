# Evolution Loop Pilot: Prism Observatory

**Finding:** WebGL2 full-target MSAA resolve uses a framebuffer blit. The blit obeys the scissor left by the last camera. A later camera that samples the result sees black or stale areas outside that scissor, even though the multisample source was rendered in full. In this case it is a real visible clipping defect, not an assumed resize/rebind problem.

Prism Observatory renders a procedural prism with two colored beacons into a native target. A second camera draws an inset at `[0, 0, 80, 48]`. The app resolves the first target after the inset, and a third camera samples the resolved texture. Click or tap to change both beacons and resize `192×128 → 240×160 → 192×128`. The browser check inspects the **same** drawn canvas frame; it never calls `readColor()` or issues an additional resolve to obtain the proof.

The fix temporarily disables scissor for the resolve blit and restores its previous enable state in `finally`. It leaves the scissor box, framebuffer bindings/cache and single-sample path unchanged. No application workaround, CI workflow, dependency, generated bundle, or production setting is part of the patch.

## Replay

- Engine baseline: `e29c73f82f606a27a06eaeb99dcd609839774f9b` (main when pinned). Fixed source: this change to `src/air/rendering/render-target.ts`.
- Cloud browser: Linux Chromium Headless Shell `158.0.8127.18` with WebGL2 / ANGLE SwiftShader, Playwright `1.60.0`. Use a browser with exact 4× RGBA8 renderbuffer support; the fixture never silently falls back to 1×.
- Run from the repository root with Node and its lockfile dependencies installed. Make Playwright resolvable (for instance via a separate tools directory in `NODE_PATH`).

```sh
NODE_OPTIONS=--max-old-space-size=7000 npm run build
python3 -m http.server 48733 --bind 127.0.0.1 &
server=$!
trap 'kill "$server"' EXIT
AIR_PILOT_CHROMIUM=/path/to/chrome-headless-shell node tools/verify/render-target-resolve.cjs
```

To reproduce the failure, copy just the two fixture files and the verifier to a clean baseline checkout and rebuild there; do not copy the fixed runtime source or an old SDK bundle. Expect verifier exit 1 and six right-beacon mismatches. Fixed build exits 0. SDK hashes vary with build stamps and are recorded, not used as golden pixels. The raw browser observations live in [the replay receipt](evolution-pilot-msaa-resolve-2026-12-02.json).

For a visual check, open `http://127.0.0.1:48733/test/fixtures/render-target-resolve/` (without verification flags). The button switches the image between teal/amber and violet/yellow. The page is an internal fixture, not an exhibition deployment.

## Results

| Check | Original main | Fixed |
| --- | --- | --- |
| 4× + inset, right beacon, initial/restored (both viewports) | `[0, 0, 0, 255]` | `[16, 218, 212, 255]` |
| 4× + inset, right beacon, first resized frame (both viewports) | `[0, 0, 0, 255]` | `[214, 58, 219, 255]` |
| 1× + inset / 4× + full viewport | Both controls already show the correct beacons | Still pass |
| Scissor enable/rectangle, framebuffer binding, reset frame hash | Preserved | Preserved |
| Type check and focused Jest | Not rerun on baseline | Pass; 14 tests |

A separate regression run exercised the locked historical Liquid Glass, Caustic Basin and Particle Life test inputs from Evolution Loop commit `20a648a43cfbdfe96e1aac52234f7f54e4cc3819`. For this regression only, each runner was copied locally and its expected SDK hash replaced with the new build's hash; browser pins, application bytes and assertions were unchanged. All three passed: Liquid Glass had zero residual pixels in 6,144 samples, Caustic Basin changed the three expected buffers and reproduced exactly, and Particle Life kept all 2,400 particles finite/in bounds and responded to the held pointer. These are regression checks, not a new independent sign-off on the historical campaign.

Coverage is scoped to the tested cloud paths. A separate reviewer, hardware/browser matrix, storage recovery and production release are not established by this receipt.
