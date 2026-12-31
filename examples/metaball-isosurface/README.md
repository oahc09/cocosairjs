# Pelagic Forms · Metaball Isosurface

With the repository example server and a source-matched SDK, open `/examples/metaball-isosurface/index.html`. Choose **WebGL2** or **WebGPU** below the instrument; a missing backend is reported rather than substituted. Both paths use the same native `AirMarchingMesh`.

- Ten moving compact fields blend into a rounded floor field. A separate graphite plinth gives a fixed silhouette for judging changes. Drag to move one source, or single-step and play/pause to watch the intersections.
- **Soft liquid pool** builds a bounded ripple sheet from a different scalar field, not a recolour. Threshold changes the isosurface itself; scale changes the scene transform. Grid changes rebuild the mesh; the same handle publishes real index counts and upload sizes.
- **Reset** restores seed 7, a stopped clock, phase 0 and grid 28. The first field range and settings are identical on both backends. The 40³ control is a higher-density interactive example, not a claim that a mobile device meets a given budget.

Actual control and resize/disposal gate: `node tools/verify/upstream-ex06-ex07-examples.cjs`. The upload readout is logical CPU-submitted bytes, not observed physical bus bandwidth.
