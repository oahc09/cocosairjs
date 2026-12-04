# Depth-aware frost and dielectric exit optics (WebGL2)

[Shader helper](../../examples/shared/depth-dielectric-optics.glsl) ·
[Native fixture](../../test/fixtures/codevember-optics/) ·
[Cloud receipt](../rendering/codevember-optics-cloud.json)

These are opt-in **custom Effect** building blocks. They do not change default glTF or
PBR, and they do not require new public runtime APIs. The shared shader helper is used
by the fixture's emitted Effect JSON and can be included at effect authoring time with
`buildEffectJson`. Its inputs and output are independent of the fixture's artwork.

## Frost by receiver depth

Use one full-viewport perspective WebGL2 camera pair at 1×. Match transforms,
vertical FOV and near/far planes; the first camera captures only opaque receivers at
lower priority. Keep the translucent consumer off the capture camera's layer. Allocate
the target after engine initialization and update the shader's backing-buffer dimensions
in the same resize path as the target.

```js
const target = createAirRenderTarget({
    width, height, samples: 1,
    colorFormat: 'rgba8', depthFormat: 'depth24-stencil8',
    filter: 'linear', colorMipmaps: true,
});
const detach = target.attachCamera(backgroundCamera);
const color = target.bindColor(material, 'sceneColor');
const depth = target.bindDepth(material, 'sceneDepth');
```

With the capture camera finished, both inputs represent the same frame. The color
attachment is a filterable copy with a mip chain; the depth view uses nearest sampling.
Sample both at the same bounded projected UV; for direct UV the fixture uses
`gl_FragCoord.xy / backingSize`. Convert standard non-reversed perspective depth to
positive view-space Z using `airOpticsViewDepth`. If an opaque hit is behind the
front glass surface, `airOpticsReceiverGap` returns the view-axis gap capped to the
specified maximum thickness; clear depth or foreground receives zero extra blur.
Convert the gap to a color mip with `airOpticsFrostLod`. The footprint scale should
be zero for a clear material and increase with the chosen roughness response. Its
units are pixels per view-space unit. Bound the maximum LOD to
`target.info.colorMipLevels - 1`. Use the material's silhouette and color-space
policy in your own shader. Detach both material bindings and the camera before
disposing the target.

This approximates the opaque view-axis distance, not distance accumulated along a
true refracted ray. Coarse mips can blur across occluder edges near silhouettes;
this fixture only checks a decoy far enough outside the measured interior. Do not
assume orthographic depth, reversed-Z, multiple intersecting transparent layers,
or MSAA-resolved depth. The separate [small-viewport MSAA color case](https://github.com/oahc09/cocosairjs/pull/33)
does not prove MSAA depth. Existing `configureOptics({ projected, roughnessMipmaps })`
does not bind receiver depth to the built-in glTF physical material; migrate only
custom effects unless that path receives its own separate API and regression.

## Exit refraction and TIR

`airOpticsTraceDielectric` takes a world-space entry point, unit incident direction,
unit entry normal pointing toward the incident air, a point on a finite approximation
of the exit face, unit exit normal pointing toward the internal incident ray, and IOR
≥ 1. It returns exit position, interior travel distance, an outgoing or reflected
unit direction, and separate hit/TIR indicators. Reject the output if there is no
forward intersection with the specified plane. On TIR do not sample a transmitted exit;
use the reflected direction for an explicitly bounded internal-bounce or environment
fallback. Attenuation by the returned distance and Fresnel/reflection weighting are
material responsibilities. A real curved closed mesh must first supply its own exit
intersection (e.g. an analytic sphere or an explicitly selected back-face
representation). This helper traces no additional internal bounces and does not find
an exit on arbitrary meshes.

## Verification

From a CocosAirJS checkout that includes filterable render-target color mips (the
rebuild below is from `e29c73f82f606a27a06eaeb99dcd609839774f9b`):

```sh
npm run build
node test/fixtures/codevember-optics/generate.mjs
python3 -m http.server 48892 --bind 127.0.0.1 &
SERVER=$!
NODE_PATH=/path/to/playwright-and-pngjs \
AIR_OPTICS_CHROMIUM=/path/to/chromium \
  node tools/verify/codevember-optics.cjs
kill "$SERVER"
```

The verifier hashes the **served** bundle against the local build, reads native
canvas output, and checks the source/filter/binding effects before teardown. On
Chromium 158.0.8127.18 with ANGLE SwiftShader, 960 × 640 at DPR 1, both raw stripe
bands have modulation 189.33. In the first draw after swapping receiver geometry,
the near/far case flips from 170 / 0.67 to 0.67 / 170. Equal near depths give
170 / 170; a fixed LOD 2 gives 130 / 130 even at different depths. A foreground
marker and an empty depth sample yield zero added gap. A distant outside marker
does not alter the specified interior pixel. The six Bolt output pixels agree with
a separate trigonometric CPU oracle: for 0°, 15°, and 30° incidence, parallel faces
recover the incident direction while a 35°-inclined exit shows TIR only above critical
incidence. When the exit is inclined its hit location also changes. This is a
controlled analytic plane-pair proof, not a Bolt material screenshot comparison.

The tested SDK SHA-256 is
`56cae0a9c44205552f0113699840770c24ec77740233ae7f5ac197e110890e29`. Compiler-map
source binding passed for 1,049 source entries; the binding receipt SHA-256 is
`cfe1e4805e22181cb9ebf712d9ec90e601d19938dd9e4f7f175d1bc319700ca2`.
Cloud software GL is not physical-device output or performance evidence.
