# Review a timed VFX using actual frames

Use for a short effect that needs visual feedback: plan the beats, build the
smallest playable effect, capture it, inspect, revise. Do not mistake a
successful schema check, a changed pixel count, or one attractive screenshot
for a visually accepted effect.

1. **Plan in ticks.** State the trigger, anticipation, peak or contact, release,
   and rest. Fix the seed, observation camera, viewport and DPR. Assign roles
   such as core, glow, sparks and ground response. Keep the effect callback
   separate from host camera shake, hit-stop, sound and gameplay state.
2. **Choose the time model.** For a time-sampled effect, pause playback, seek
   or sample the target tick, then draw explicitly. For collisions, feedback,
   or native stateful particles, reset seed and inputs and replay each fixed
   tick. Seeking a scalar track does not rewind a particle system.
3. **Separate drawing from capture.** Use one AIR clock. For a prepared pose
   `createStepClock().step(0)` may render and call update without advancing
   positive simulation; prove that for this effect. Capture passively from the
   page _after_ that draw and compare counters before/after two captures.
   The default Agent Review capture advances a frame. Use it for provenance or
   diagnostics where stepping is intentional, not exact-frame snapshots.
4. **Review two kinds of images.** Label a phase sheet with each tick and
   expected beat. Add consecutive frames around fast transitions such as
   contact or the peak. Look at silhouette, layer hierarchy, timing, readable
   contrast and rest/reset. If matching a reference, align contact or another
   event first; report differences rather than assuming matching timestamps.
5. **Keep a negative.** A flat-brightness halo, premature splash, or repeated
   impact must fail the same oracle. Record scene/SDK hash, backend, seed,
   viewport/DPR, frame identifiers, immutable captures and actual differences.
   Keep cloud software, hardware and full art approval distinct.

The repository [original halo and rain pilots](https://github.com/oahc09/cocosairjs/blob/main/tools/verify/vfx-review/README.md)
use only AIR and procedural geometry. A local package workflow can implement
the same checks without the source-tree fixture. For exact-clock precedent,
see [Evolution Loop C0](https://github.com/oahc09/cocosairjs-evolution-loop/blob/main/pilots/controls/capture-clock/README.md).
For the upstream authoring idea see [Maneki's workflow](https://github.com/francosae/maneki-vfx/blob/38e2a71403ebbf30bab5836360419b0c7c5a9a32/docs/how-it-works.md).
This recipe does not import Maneki, define a new VFX format, or require a new runtime.
