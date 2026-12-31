# glTF direct BRDF quality — engineering scope

This slice fixes the actual KHR_materials_anisotropy tangent frame and direct GGX lobe, and adds an explicit direct-loader quality experiment. It does not claim full G11, IBL parity or physical-GPU acceptance.

## Actual direct anisotropy fix

Source authority: Khronos KHR_materials_anisotropy README (blob 5adb68e16dd4f84fdbba991715cec3216665cf3b), reference BabylonJS #19436/#19457 at the taskbook pins. The tangent-direction alpha is mix(roughness², 1, strength²), with perpendicular alpha unchanged. Both GGX D and the height-correlated Smith visibility use those same axes. The physical shader now carries the actual mesh tangent even when no normal texture is present (separate combined tangent macro, not a hidden normal texture). It orthogonalizes the tangent to the actual shading normal, keeps the supplied handedness, then rotates the orthonormal frame by the material/texture direction. Positive anisotropy uses Schlick Fresnel from original F0 and physical D×V in the primary directional-light pass. Zero strength and absent extension retain the historical legacy path.

Actual independent oracle, dual Chromium software WebGL2/WebGPU: authored glTF with explicit X versus Y tangent, +90°/33° rotation, negative-handedness, two roughness values and actual asymmetric normal texture. Old X/Y interpreted as the same world tangent; identical actual lit red 0.045776. Raw RGBA16F new X/Y lit R 0.133911/0.018539, Y and rotated X exact. Raw independently instrumented D×V max relative error 0.0392%, vs old 12.78%–296.48%; T/B vector error ≤0.000150. Actual unmodified zero/absent extension results unchanged. Separate receipts ex09/anisotropy-direct-red.json and anisotropy-direct-green.json; existing physical, clearcoat, anisotropic, iridescence suites 51/51. A diagnostic instrumented shader is used only to observe the actual production function and tangent frame; distinct uninstrumented lit samples are retained.

## Explicit direct multiple-scattering experiment

Use the dedicated direct loader constructor option:
    const loader = new GLTFLoader({ directGGXMultiscatter: true });
    const asset = await loader.parseAsync(glb);

The option is not global, is not passed into the native URL-only cache, and is not applied to unlit materials. It selects the physical variant and explicitly changes the **primary directional** BRDF. Defaults and IBL stay on the existing rendering path. The direct energy compensation uses a white-Fresnel directional hemispherical GGX albedo Ess, not the IBL Fresnel-split lookup or an exposure increase. Schlick Fresnel is per light, with factor 1 + F × (1/Ess − 1). Diffuse below the lobe is recomputed from the original metal-gated color and attenuated once by reflected energy; optional clearcoat attenuates the direct base lobe by its compensated reflection. Anisotropic compensation uses the isotropic proxy with geometric-mean alpha (an approximation, not a full anisotropic integral). MaterialX published analytic fit numeric coefficients, reference BabylonJS PR19457 commit e460f9fdb017e94d61baff6c57250ecb6f17e635. Direct Ess is bounded with NV 0.1–1 and alpha ≥0.002 for stability. Independent 20 white-directional samples × 65,536 halfvector importance samples found max relative error 1.921%, corrected white energy deviation ≤1.959%; CPU reference is recorded separately.

Actual native quality result: same-source ESM 9e0f5e56… (1,081 source paths), both Chromium158 software WebGL2 and WebGPU 11/11. Nine actual white metal view/roughness combinations: NV 0.1/0.6/1 × roughness 0.2/0.6/1, observed RGBA16F Ess versus independent numeric integration max 1.9209%; independent hemispherical Ess multiplied by actual native white compensation has max 1.9302% error (not a GPU hemisphere-integration claim). Actual dielectric F=0.0400085, C=1.0908203; actual white+clearcoat direct underlying-lobe attenuation 0.95963756 versus independent 0.95965840. Untouched native lit pixels are nonzero. Existing adjacent source suites 51/51, TypeScript pass. The final energy-enabled SDK with the option off repeated all 18 actual anisotropy and identity rows exactly (including untreated lit and instrumented diagnostics); direct-multiscatter-default-aniso-regression.json. See ex09/direct-multiscatter-native-green.json. New public option source is present; regenerate the consolidated tracked declarations/inventory after remaining public U11 work; the earlier generated U10 artifact predates this option.

Unverified boundaries: physically measured GPU and full G11; full IBL/anisotropic environment and additional directional/punctual/area lights; continuous crossing from the legacy default to the physical quality path, omitted-tangent fallback, bump+anisotropy combinations, all specular/clearcoat texture combinations. Normative glTF default for anisotropyStrength is 0 even with texture; existing AIR compatibility default (1 with anisotropy texture) is explicitly not changed by this direct-path repair and needs separately reviewed migration. No claim that a primary direction-only opt-in is a complete physical rendering overhaul.

## Next source-first work

- POM: three.js #36134 commit 6f694ad364203de760f9bfe917970625eb2267ac, examples/jsm/tsl/utils/parallaxOcclusionMapping.js blob 9c8c417d53ef311145e0d7a9702d6ca9c8fcd03c. Height white is unrecessed surface; black deepest, view-dependent adaptive UV march and refined intersection; genuine normal/texture scene and CPU intersection oracle. Height field changes material UV, not silhouette or real depth unless a separately designed depth path exists. Explicit clamp/wrap/discard policy.
- KHR_materials_retroreflection is now **ratified** by Khronos (README blob 9ae9d6a73a192a408cce9034d018343819f32a97). Implement schema and R-channel linear map with factor default 0; MRM reflects the outgoing V about N, then blends reciprocal BRDF by factor. Include normal/tangent interactions and actual lighting/view coincidence versus ordinary mirror lobe, not eyeballed highlight.
- IBL and additional light routes: inspect the inherited legacy template separately from direct anisotropy. Per-light dispersion must start from immutable IOR for each light. Reuse existing U12 scene color ownership; no duplication of #114. Keep ordinary defaults and historic benchmark thresholds.

## UV-only parallax occlusion

Known source direction: three.js [#36134](https://github.com/mrdoob/three.js/pull/36134), pinned change 6f694ad364203de760f9bfe917970625eb2267ac. CocosAirJS exposes an **AIR-specific** glTF extension, not a Khronos extension:

```json
{
  "AIR_materials_parallax_occlusion": {
    "heightTexture": {"index": 2, "texCoord": 0},
    "heightScale": 0.08,
    "minLayers": 8,
    "maxLayers": 32,
    "boundary": "clamp"
  }
}
```

The height texture is R-linear (white = surface, black = deepest recess). Scale is UV units in [0,0.25], default zero. Layer bounds satisfy 4 ≤ minLayers ≤ maxLayers ≤ 64; the camera-facing cosine selects adaptive layers. A bounded march followed by seven bisection refinements finds the first height crossing. The derivative cotangent frame comes from the geometric surface and the selected base UV set, not the already perturbed normal map. The height texture uses its own independent KHR_texture_transform and fixed LOD selected before the divergent march. Only texture slots with the same effective UV set are shifted; their own transforms apply afterwards.

Active POM requires opaque, lit WebGL2/WebGPU materials and clamp boundary. It intentionally does not displace mesh geometry, write parallax depth, modify shadows, implement alpha clipping, or claim self-shadowing. Scale zero takes the historical material path. Height field and other maps may use UV0 or UV1, but two independent UV sets are never conflated.

The conformance work uses an authored 64×64 constant/ramp height texture, actual glTF loader, an independent bilinear height solver and native RGBA16F readback. On the measured software adapters, normal incidence, oblique, absent tangent, white height, transformed height, unrelated UV set, UV1, asymmetric normal map and grazing clamp agree with the independent oracle. Geometry coverage and raster depth remain unchanged at equal camera state. This is a technical test, not physical-GPU or flagship visual certification.

## Ratified KHR_materials_retroreflection

Source authority: [Khronos ratified extension](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_materials_retroreflection) README blob 9ae9d6a73a192a408cce9034d018343819f32a97. This is a MRM lobe, not an emissive outline or camera-facing color hack.

```json
{
  "KHR_materials_retroreflection": {
    "retroreflectionFactor": 0.8,
    "retroreflectionTexture": {"index": 3, "texCoord": 1}
  }
}
```

The optional texture multiplies the scalar by its linear R channel; the scalar is [0,1] and defaults to zero. The BRDF evaluates the normal microfacet lobe and the MRM variant with Vretro = 2N(N·V) - V, then blends their values. Clearcoat and sheen retain separate lobes. Unlit and pbrSpecularGlossiness are excluded by the ratified extension. Material creation uses the physical forward path when active.

Measured support: primary directional and ordinary forward additive point lights, with independent raw MRM lobe/oracle checks and reverse-order point-light controls; ordinary environment cube reflection uses its mirrored sampling direction and the same prefiltered roughness. The authored opposite-face red/blue cube test verifies the actual sampled color transition. Probe/planar combinations, clustered paths, anisotropy/iridescence/other layered cross-extension conformance, physical GPU performance, and the full G11 acceptance remain separate; no claim of complete extension coverage is made. Zero scalar preserves the historical rendered output.

Evidence and original source-bound native readbacks are under `ai/ledgers/upstream-2026-12-31/ex09/`.
