# Exact production real-time LBS WGSL and native previous palette snapshot

Standalone native Chromium158 software WebGPU, production SKIN_WGSL and
SKIN_SNAPSHOT_WGSL extracted verbatim except the actual compile-time palette
row count (90). The current palette is a real UNIFORM|COPY_DST GPU buffer,
without COPY_SRC; the owned previous palette is UNIFORM|STORAGE. Native
indexed raster uses the actual observed interleaved uint32 joints /
float32 weights layout (stride 88, offsets 24/40). The final vertex has
two actual joint weights (.25, .75), while each phase writes a different
current palette. Native compute captures the current palette after raster.

First native invocation reports compilation[] and validation null for every
frame. The initial fixture mistakenly required >500 interior pixels in the
rest triangle, but its authored geometry at 64x64 has exactly 495 pixels within
the 0.05 barycentric margin, independently rechecked using exact rational
half-plane area ratios. Actual invalid 495/495, not a missing raster.
This RED receipt remains, and the new fixture requires exact 495/495.
Motion frame 0→1: 629/629 nonzero, independent UV error
0.00027700570913463674 and depthMax 0.
Motion frame 1→.25: 526/526 nonzero, independent UV error
0.0003634677844101264 and depthMax 0.
The latter eliminates a fixed bind-pose history substitute.

This standalone test does not prove engine integration, actual legal glTF
descriptor/queue order, lifecycle reset, or physical GPU acceptance.

After exact geometry-count fixture correction, standalone rerun naturally
exited 0. Both raw reports preserve the same production source/shader/compute
hashes and native motion values; the first assertion red was not erased.
