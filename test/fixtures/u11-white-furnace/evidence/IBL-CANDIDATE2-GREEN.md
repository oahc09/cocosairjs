# U11 IBL second opt-in candidate · actual measured GREEN

2027-01-01, original cloud Chromium 158 software WebGL2 / WebGPU. SDK SHA256 dc34b66b68afb898dd4e6f77f1a53f891ecf7372712276425965636401a1ba3e, exact compiler binding 1092 (receipt d507bf3034f5e8700e3df7eac26205ddd01a5d27fbf8d4e9b2c6dba9a8d87304). Full native candidate gate naturally exited 0. Production core was independently implemented by the primary owner, not modified in this evidence branch.

## Uniform white, no external energy

| Energy result | WebGL2 | WebGPU |
|---|---:|---:|
| Existing default and direct-only combinations | 144/144 stored and linear exact vs initial RED | same |
| IBL-opt-in white dielectric | 48/48 radiance 1.0000 | same |
| IBL-opt-in white 50% metallic | 48/48 radiance 1.0000 | same |
| IBL-opt-in white conductor | 48/48 radiance 1.0000 | same |
| Independent direct-only control, IBL option off/on | 4/4 exact | same |

576 actual native material samples plus independent controls: same unit-white sky/cube and ground, no direct contribution during IBL. Black cube and IBL-off reflection zero; restored cube exact; unit Lambert control one; native raw and calibrated final-output witnesses checked. All cases include the same original roughness, metallic, anisotropy, N·V and azimuth matrix and true loader macro selection. Strict target for all 288 opt-in white samples remains ±5%, and is met without energy values being fed back into the engine. Half metallic's first-candidate lower-energy failure (.628418–.828613) is corrected after independent dielectric/metal lobe calculation and mixing.

## Independent A/B numerical witness (separate from furnace gate)

A test-only effect clone observes the real production `airIBLAB` value, its actual alpha and N·V before output transfer. It does not edit the fit, use oracle values in rendering, or substitute diagnostic color for composed-material output. Compare against independent 262,144-sample GGX slope-space integration; isolate coefficients with Ess = A+B and B = (integral(F0=.04)-.04*Ess)/.96. For positive anisotropy the current implementation uses geometric-mean alpha, so the comparison is to that **isotropic proxy**, not a true anisotropic IBL integral.

| Maximum absolute error across 9 pairs per type, per backend | A | B | Ess |
|---|---:|---:|---:|
| Isotropic | .00745215 | .00215975 | .00733855 |
| Geometric-mean alpha proxy | .02545181 | .00155488 | .02610815 |

AB actual values also agree between native backends. This bounds the tested fit's numerical difference independently of the white-furnace identity, which alone would not detect A/B distribution errors. No additional universal per-coefficient threshold is invented. Full samples are in the gzip raw receipt.

### Re-run

`AIR_TEST_IBL_COMPENSATION=1 AIR_TEST_IBL_AB=1 node tools/verify/upstream-u11-white-furnace.cjs receipt.json` with the candidate SDK and browser environment. The exact source tree is independently verified when using AIR_BUILD_SOURCE_ROOT / AIR_CANDIDATE_SOURCE_ROOT. `ibl-candidate2-green.json.gz` preserves actual raw results. Prior RED baseline and first candidate remain independently reviewable in this directory and their exact introducing commits.

Scope: uniform white, ordinary global-cube IBL, tested physically motivated metallic/roughness matrix and approximation coefficients. This does **not** establish arbitrary non-uniform HDR environment convolution, perfect anisotropic orientation distribution, multiple layered clearcoat/sheen/transmission interactions, probe/planar parity, spectral accuracy, or physical device performance.
