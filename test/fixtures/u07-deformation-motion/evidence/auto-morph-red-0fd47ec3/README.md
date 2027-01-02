# Actual first automatic Morph native validation failure

Native Chromium 158 WebGPU software, source 1092/1092 and candidate checkout
b03678b16fcf261424aa597e2c619f469a8b6216, DEV
0fd47ec3f9f28e82aae24c47eabfbc61147d0e650b2eb25684ff90913671b518.
The new integrated verifier naturally exited 1. Native WGSL compiler explicitly
reports line 30:11, identifier `target` is a reserved keyword. This is not a
motion or geometry oracle pass. Color geometry still rendered, but automatic
motion shader creation failed, and skin was not reached. Preserve the original
raw report and seven preceding PNGs; the narrowly scoped candidate replaces
that reserved variable identifier with targetIndex. Actual native rerun required.

The narrowly corrected exact production shader was independently validated
through `tools/verify/upstream-u07-morph-shader-compile.cjs`, using native
software WebGPU, actual RGBA32F displacement texture, identical resource
layout and indexed raster into RGBA16F. Natural exit 0, no compiler messages
or validation errors, 629 real nonzero interior samples, independent analytic
UV error 0.00027700570913463674, depth error 0. The source/actual shader hashes
are in standalone-fixed.json. This does not establish engine integration;
the full source-bound SDK and actual glTF scene still require revalidation.
