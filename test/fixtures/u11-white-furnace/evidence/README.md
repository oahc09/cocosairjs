# U11: white environment IBL diagnostic — measured RED

2027-01-01, original cloud, Chromium 158 software WebGL2 and WebGPU, source-matched SDK `b047226e...`, 1092 compiler inputs. This diagnostic does not modify any production material/shader, default, exposure, benchmark or renderer. No physical GPU or spectral acceptance.

## Measurement

Genuine glTF plane with authored tangent; 1×1 uniform white cubemap on all six sides, ordinary IBL with white hemispheric sky and ground, LDR unit ambient illuminance. Directional light exists but has zero illuminance (the BRDF approximation remains on its normal path); no punctual lights. Target is a real RGBA16F attachment and read with native GL or GPU buffer copy. Independently check Lambert diffuse-only response = 1, black environment and IBL-disabled white metal = 0, restoring white gives bit-identical reflection. No scaling by measured outputs.

The native material's unmodified renderer output uses the legacy gamma chunk's sqrt transfer. An explicit diagnostic clone bypasses only `CCFragOutput(color)` to observe linear pre-output. Known emissive RGB .25/.5/.75 in absence of lighting produced native stored [.5,.70703125,.8662109375] and raw [.25,.5,.75]. This calibrates legacy gamma-2, not IEC sRGB. The measured maximum absolute discrepancy between native decoded and diagnostic pre-output was 0.0010414 on both backends. Initial calibration incorrectly assumed IEC sRGB, failed with error .041933, prompting inspection of the actual source; no result was accepted under that assumption. Early GL2-only pure-metal observations agreed, but initial mixed-material setup used an incorrect ground alias; the final receipt checks exact native sky/ground [1,1,1] and the unit Lambert control.

The independent oracle integrates anisotropic Smith GGX through slope-space NDF sampling with the halfvector-to-reflection Jacobian, 262,144 samples per combination; independent 65,536-sample pass changes single-scattering integral by at most .0002941. The single-scattering integral is not a full multiple-scattering reference; for perfectly white conductor all-order ideal furnace = 1 is an independent conservation condition.

## Final actual results

| Metric | WebGL2 | WebGPU |
|---|---:|---:|
| Native rows | 144 | 144 |
| White-metal rows outside 1 ±5% (default + direct-only quality option) | 48/48 | 48/48 |
| Roughness .2, white metal | .89013672 | .89013672 |
| Roughness .6, white metal | .66992188 | .66992188 |
| Roughness 1, white metal | .44995117 | .44995117 |
| Maximum pure white-conductor shortfall | 55.0049% | 55.0049% |
| White dielectric range | 1.015625–1.258789 | same |
| 0.5 metallic range | .732910–1.074219 | same |
| Direct-only quality on/off maximum IBL change | 0 | 0 |

Matrix: roughness .2/.6/1, metallic 0/.5/1, anisotropy absent/.65, N·V 1/.6/.2 and orthogonal azimuths for oblique anisotropic views, native loader option `directGGXMultiscatter` absent/true. All 288 linear RGBA readings match across backends. The measured white conductor at rough 1/N·V1 is .449951 versus independent single scatter .306852819; cannot call either all-orders unity. The default and explicit **direct** option both leave this IBL path unchanged.

## Root-cause candidate and remaining work

The legacy `vendor/builtin-source/editor/assets/chunks/legacy/shading-standard-base.chunk` BRDFApprox fit, when F0=1, algebraically sums AB terms to approximately `1 − .55 roughness`. That explains all three observed roughness outputs and lack of view/anisotropy dependence. The original final IBL path uses `env * lightIntensity * specular` plus hemispheric `ambDiff * diffuse` (lines near 307–317). `src/air/assets/gltf/material/physical-effect.ts` around 547–580 implements direct opt-in compensation by updating `specularContrib` / `diffuseContrib` only. It does not modify those IBL terms. White dielectric can exceed one due to uncompensated added specular plus unattenuated diffuse; this final receipt now verifies unit diffuse independently.

This is a real failing quality gate, not a default change proposal or a repaired result. The task owner must implement and explicitly opt in to an independently validated IBL energy path; preserve existing defaults unless separately agreed. The white environment measurement alone does not certify arbitrary HDR environment convolution, complete layering/sheen/dispersion or anisotropic sampling accuracy.

Re-run: `node tools/verify/upstream-u11-white-furnace.cjs receipt.json`. Set AIR_SDK_DIR and CHROME_BIN as applicable; for an externally located compiler map set AIR_BUILD_SOURCE_ROOT, then every compiler-source SHA is checked against the actual worktree too. Expected current result: natural exit 2 (measurement completed but quality acceptance false); exit 1 indicates a harness/input failure, not a measured quality rejection. Raw results retained in `white-furnace-red.json`.
