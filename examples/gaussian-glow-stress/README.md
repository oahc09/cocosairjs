# Lumen Observatory · Gaussian / Glow Stress

Serve the repository with its normal example server and open `/examples/gaussian-glow-stress/index.html`. Build the SDK from the same source first. The default photograph uses the original multiscale bloom. Nothing changes the engine's default.

1. Choose **Exact Gaussian · full**, then **Paired Gaussian**. Both process linear premultiplied HDR; radius 10 uses 21 versus 11 texture samples per axis. The paired path is a positive-weight regrouping, not an artistic approximation.
2. Turn **Local ROI** off/on on the solitary beacon. The same final picture should cost fewer shaded fragments. Dense fields or transparent emitters require full coverage; an edge beacon instead clips a conservative rectangle to the image edge.
3. Choose radius 22, exposure, or a new seed, then **Reset** for the original photograph. The page reports actual post-process coverage; clears and the final tone-mapping pass are excluded.

WebGL2 forward + renderable RGBA16F required. Explicit WebGPU selection produces an unsupported diagnostic, never a claimed WebGPU measurement. Native interaction gate: `node tools/verify/upstream-ex06-ex07-examples.cjs`. Software results are not physical GPU frame times.
