# G07 EX11 locked rich actual latest revalidation

Official unmodified upstream-sunlit-water-laboratory.cjs, integrated HEAD
b06e3ddf7852b6bd3a7ade6f3e4e38bb0650e360, actual source-bound DEV
e50606deda6e85c9d3f1f3a332291380a51be9ed563c90f36e67aac0bee0c6eb,
compiler receipt c5d8c4e0902caee9bb860c5237c0d8802325af82ba3bb554c98f1a0c502979b5,
1095/1095 exact. Actual Chromium158 WebGPU software 31 states and
WebGL2 2 explicit fallback states, natural exit 0, both closed, no page,
native, external errors or warnings. All 33 actual fresh screenshots
individually SHA256 checked and **byte-identical** to the prior locked
default matrix screenshots. Canvas native UI hashes exactly unchanged
on all three scales.

Official unchanged Gaussian SSIM method, fixed y65:390 x40:600 core,
no composition/ROI/threshold adjustment: 67% .9559934310640255 (PASS),
50% .9090958172826935 (FAIL). Current 100/67/50 images exactly match
prior locked images (full file SHA manifest in png-identity.json).
No sign-off of G07 50%.

Source-first diagnostic: archived uniform backdrop patch y18:57 x355:605
(ONLY diagnostic; never acceptance ROI) mean RGB100/67/50 =
165.319 /159.471 /146.131, no-AO50=165.333 constant,
prior native-depth-only diagnostic50=149.094 with residual stripes.
This indicates actual scale-dependent HBAO bias, not general TAA blur alone.
Custom WebPipeline sets cc_screenSize from each actual render pass dimensions;
don't assume a stale global full-size value. The pinned HBAO GLSL4
GetLinearDepth applies a [-1,1] transform to native [0,1] depth; the
previous depth-only diagnostic was inadequate. Inspect actual AO/depth
readback and finite native inverse-projection + exact texel-center
reconstruction; retain actual composition, AO, and unchanged reference.
These are hypotheses, not a proposed accepted core change.
