const LOW_PRECISION_SAMPLE = 'vec4 lightmap = texture(lightingMap, luv);';

const floorFootprint = `vec4 lightmap = vec4(0.0);
    highp vec2 chartDx = dFdx(luv);
    highp vec2 chartDy = dFdy(luv);
    for (int py = 0; py < 4; ++py) {
      for (int px = 0; px < 4; ++px) {
        highp vec2 offset = (float(px) * 0.25 - 0.375) * chartDx
                          + (float(py) * 0.25 - 0.375) * chartDy;
        lightmap += textureLod(lightingMap, luv + offset, 0.0);
      }
    }
    lightmap *= 0.0625;`;

const softenContact = `vec4 lightmap = texture(lightingMap, luv);
    const vec3 lumaWeights = vec3(0.2126, 0.7152, 0.0722);
    float shadeLuma = dot(lightmap.rgb, lumaWeights);
    float shade = 1.0 - smoothstep(0.016, 0.18, shadeLuma);
    lightmap.rgb = mix(lightmap.rgb, vec3(shadeLuma), shade * 0.28)
                   * vec3(1.08, 1.02, 0.94) * (1.0 + shade * 0.20);`;

const smoothDiffuse = `vec4 lightmap = texture(lightingMap, luv);
    highp vec2 pitch = 1.0 / vec2(textureSize(lightingMap, 0));
    vec3 left = textureLod(lightingMap, luv - vec2(pitch.x, 0.0), 0.0).rgb;
    vec3 right = textureLod(lightingMap, luv + vec2(pitch.x, 0.0), 0.0).rgb;
    vec3 up = textureLod(lightingMap, luv + vec2(0.0, pitch.y), 0.0).rgb;
    vec3 down = textureLod(lightingMap, luv - vec2(0.0, pitch.y), 0.0).rgb;
    vec3 span = max(max(left, right), max(up, down)) - min(min(left, right), min(up, down));
    float edge = max(span.x, max(span.y, span.z));
    vec3 filtered = (4.0 * lightmap.rgb + left + right + up + down) * 0.125;
    lightmap.rgb = mix(filtered, lightmap.rgb, smoothstep(0.015, 0.04, edge));`;

// Grade the displayed neutral surfaces in linear space. Keep strongly colored bounce visible.
const matteGrade = `
    const vec3 luminanceWeights = vec3(0.2126, 0.7152, 0.0722);
    float luma = dot(lightmap.rgb, luminanceWeights);
    float hi = max(lightmap.r, max(lightmap.g, lightmap.b));
    float lo = min(lightmap.r, min(lightmap.g, lightmap.b));
    float neutral = 1.0 - smoothstep(0.12, 0.68, (hi - lo) / max(hi, 0.001));
    vec3 warm = lightmap.rgb * vec3(1.25, 1.0, 0.75);
    warm *= luma / max(dot(warm, luminanceWeights), 0.0001);
    float lightFalloff = smoothstep(0.04, 0.30, luma);
    highp vec2 grainUV = luv * vec2(97.0, 81.0);
    highp vec2 grainWidth = fwidth(grainUV);
    highp vec2 fraction = fract(grainUV);
    highp vec2 blend = fraction * fraction * (3.0 - 2.0 * fraction);
    highp vec4 corners = fract(sin(dot(floor(grainUV), vec2(127.1, 311.7))
                         + vec4(0.0, 127.1, 311.7, 438.8)) * 43758.5453);
    float grain = (mix(mix(corners.x, corners.y, blend.x), mix(corners.z, corners.w, blend.x), blend.y) - 0.5)
                  * (1.0 - smoothstep(0.12, 0.48, max(grainWidth.x, grainWidth.y)));
    lightmap.rgb = mix(lightmap.rgb, warm, neutral)
                   * (mix(1.01, 1.37, lightFalloff) + grain * neutral * 0.025);`;

const reconstruction = {
    floor: floorFootprint,
    'contact-display': softenContact,
    'diffuse-display': smoothDiffuse + matteGrade,
    'tall-display':
        smoothDiffuse +
        matteGrade +
        `
    float relief = smoothstep(0.10, 0.36, luma);
    lightmap.rgb *= mix(0.88, 1.18, relief);`,
    'short-side-display':
        smoothDiffuse +
        matteGrade +
        `
    float sideShade = 1.0 - smoothstep(0.035, 0.23, luma);
    lightmap.rgb = mix(lightmap.rgb, vec3(dot(lightmap.rgb, luminanceWeights)), sideShade * 0.16)
                   * (1.0 + sideShade * 0.14);`,
};

function ceilingDisplay({ min, max }, emitter) {
    const bounds = [0, 2].map((axis) => {
        const scale = max[axis] - min[axis];
        return {
            center: ((emitter.min[axis] + emitter.max[axis]) * 0.5 - min[axis]) / scale,
            half: ((emitter.max[axis] - emitter.min[axis]) * 0.5) / scale,
        };
    });
    return (
        smoothDiffuse +
        matteGrade +
        `
    // A local display response to the visible emitter, applied only to the ceiling chart.
    highp vec2 emitterCenter = vec2(${bounds[0].center.toFixed(6)}, ${bounds[1].center.toFixed(6)});
    highp vec2 emitterHalf = vec2(${bounds[0].half.toFixed(6)}, ${bounds[1].half.toFixed(6)});
    highp vec2 spread = max(abs(luv - emitterCenter) - emitterHalf, vec2(0.0)) / vec2(0.23, 0.15);
    lightmap.rgb *= mix(vec3(1.0), vec3(1.32, 1.23, 1.10), exp(-dot(spread, spread)));`
    );
}

function gaussianRGB(bytes, size, deviation) {
    const radius = Math.ceil(3 * deviation);
    const weights = Array.from({ length: 2 * radius + 1 }, (_, i) => Math.exp(-0.5 * ((i - radius) / deviation) ** 2));
    const sum = weights.reduce((a, b) => a + b);
    const horizontal = new Float32Array(bytes.length);
    const output = new Float32Array(bytes.length);
    const clamp = (value) => Math.max(0, Math.min(size - 1, value));
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const dest = (y * size + x) * 4;
            for (let d = -radius; d <= radius; d++) {
                const src = (y * size + clamp(x + d)) * 4;
                const weight = weights[d + radius] / sum;
                for (let c = 0; c < 3; c++) horizontal[dest + c] += bytes[src + c] * weight;
            }
        }
    }
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const dest = (y * size + x) * 4;
            for (let d = -radius; d <= radius; d++) {
                const src = (clamp(y + d) * size + x) * 4;
                const weight = weights[d + radius] / sum;
                for (let c = 0; c < 3; c++) output[dest + c] += horizontal[src + c] * weight;
            }
        }
    }
    return output;
}

/** Prepare the floor chart once for display, keeping source texels and alpha intact. */
export function prepareE12ContactMap(bytes, size, penumbra) {
    const narrow = gaussianRGB(bytes, size, 1.6);
    const wide = gaussianRGB(bytes, size, penumbra ? 7.5 : 5.0);
    const output = bytes.slice();
    for (let i = 0; i < bytes.length; i += 4) {
        const luma = (0.2126 * narrow[i] + 0.7152 * narrow[i + 1] + 0.0722 * narrow[i + 2]) / 255;
        const t = Math.max(0, Math.min(1, (luma - 0.015) / 0.165));
        const spread = (penumbra?.[i / 4] ?? 0.76) * (1 - t * t * (3 - 2 * t));
        for (let c = 0; c < 3; c++) output[i + c] = Math.round(narrow[i + c] + spread * (wide[i + c] - narrow[i + c]));
    }
    return output;
}

/** Preserve the low box contact core and broaden its projected shadow farther away. */
export function lowBoxPenumbra(floor, { min, max, pivot, yawCos, yawSin }, size) {
    const extentX = floor.max[0] - floor.min[0];
    const extentZ = floor.max[2] - floor.min[2];
    const spread = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const dx = floor.min[0] + ((x + 0.5) / size) * extentX - pivot[0];
            const dz = floor.min[2] + ((y + 0.5) / size) * extentZ - pivot[2];
            const localX = pivot[0] + yawCos * dx - yawSin * dz;
            const localZ = pivot[2] + yawSin * dx + yawCos * dz;
            const distance = Math.hypot(
                Math.max(min[0] - localX, localX - max[0], 0),
                Math.max(min[2] - localZ, localZ - max[2], 0),
            );
            const t = Math.max(0, Math.min(1, (distance - 0.02) / 0.13));
            spread[y * size + x] = 0.2 + 0.72 * t * t * (3 - 2 * t);
        }
    }
    return spread;
}

/** E12 presentation material using the native standard lightmap and descriptor layout. */
export function createE12LightmapEffect(engine, kind, manifest) {
    const source = engine.EffectAsset.get('builtin-standard');
    const name = 'e12-lightmap-' + kind;
    const sample =
        kind === 'ceiling-display'
            ? ceilingDisplay(
                  manifest.faces.find((face) => face.id === 'ceiling'),
                  manifest.emitter,
              )
            : reconstruction[kind];
    const programs = new Map(source.shaders.map((shader) => [shader.name, shader.name.replace(source.name, name)]));
    let patched = 0;
    const shaders = source.shaders.map(({ hash, ...shader }) => {
        const compiled = { ...shader, name: programs.get(shader.name) };
        if (!shader.glsl3?.frag.includes(LOW_PRECISION_SAMPLE)) return { ...compiled, hash };
        const fragment = shader.glsl3.frag;
        if (fragment.indexOf(LOW_PRECISION_SAMPLE) !== fragment.lastIndexOf(LOW_PRECISION_SAMPLE))
            throw new Error('E12 standard lightmap sample is ambiguous');
        patched++;
        return {
            ...compiled,
            glsl3: {
                ...shader.glsl3,
                frag: fragment.replace(LOW_PRECISION_SAMPLE, sample),
            },
        };
    });
    if (patched === 0) throw new Error('E12 standard lightmap sample is missing');
    const effect = Object.assign(new engine.EffectAsset(), {
        name,
        techniques: source.techniques.map((technique) => ({
            ...technique,
            passes: technique.passes.map((pass) => ({ ...pass, program: programs.get(pass.program) })),
        })),
        shaders,
    });
    effect.onLoaded();
    return effect;
}
