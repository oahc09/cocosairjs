# Volumetric fire, smoke and fog · EX08

The three public examples share this original native scene and controls. Use the repository's example server with a matching SDK, then open one of:

- `/examples/volumetric-smoke/index.html` — 1,000 native field particles.
- `/examples/volumetric-fire/index.html` — 10,000 native field particles.
- `/examples/volumetric-fog/index.html` — 50,000 native field particles.

Select **WebGPU** for native GPU simulation and slice accumulation, depth-aware optical composition, ray steps, and lighting. The display target follows canvas aspect/size up to a maximum axis of 768 physical pixels; field scale is separately selectable at 50%, 75% or 100%. The source/optical targets and bind groups are rebuilt at the actual dimensions; the readout exposes actual full/low sizes. Resize preserves the scalar field's simulation step, not a screenshot.

Pause, inspect the slice atlas, move the volume or adjust ray steps/light. Native **Reset seed** restores seed 2026, default light and ray settings and original bounds, without implicitly resuming paused animation. The seed recipe can reproduce the same rendered state for the same frame schedule.

The explicit **WebGL2 fallback** uses the engine's native particle billboard emitter. It has neither volume optical depth nor self-shadow, and the ray/light/slice/field-resolution controls are disabled. **Restart emitter** clears and restarts that emitter with normal engine RNG; no deterministic seed or optical equivalence is claimed. The foreground solid still uses real native depth.

Scoped public-page acceptance uses `node tools/verify/upstream-ex08-public-pages.cjs`; prior low-level native optics fixtures and shader tests are independent. This example is a draft, not a claim of hardware/mobile thermal, 720p/1080p frame-rate or 364×384 backing-screen performance.
