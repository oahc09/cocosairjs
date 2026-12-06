import { EffectAsset, gfx, Material } from 'cocosair';
import { glassEffectDefinition } from '../../shader-glass/src/effect.generated.js';

const encodeMark = 'vec3 encode(vec3 c)';
const existing = glassEffectDefinition.shaders[0].glsl3.frag;
const encode = existing.slice(existing.indexOf(encodeMark), existing.indexOf('void main() {'));

function replaceExactly(source: string, before: string, after: string): string {
    if (!source.includes(before) || source.indexOf(before) !== source.lastIndexOf(before)) {
        throw new Error('The E09 glass shader no longer matches the HUD adapter');
    }
    return source.replace(before, after);
}

const backdrop = `precision highp float;
in highp vec2 v_uv;
uniform Constants { vec4 orbit; };
out vec4 cc_FragColor;
float hash(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}
float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1,0)), u.x),
               mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), u.x), u.y);
}
float fbm(vec2 p) {
    float value = 0.0, weight = 0.52;
    for (int i = 0; i < 5; i++) {
        value += weight * noise(p);
        p = mat2(1.68, 1.16, -1.16, 1.68) * p + 8.9;
        weight *= 0.5;
    }
    return value;
}
float orbitLine(vec2 p, float radius) {
    vec2 q = vec2(p.x * 0.86 + p.y * 0.51, -p.x * 0.51 + p.y * 0.86);
    float edge = abs(length(q / vec2(1.0, 0.37)) - radius);
    return 1.0 - smoothstep(0.0006, 0.0024, edge);
}
void main() {
    float aspect = orbit.z;
    vec2 center = aspect < 1.0 ? vec2(0.64, 0.61) : vec2(0.66, 0.50);
    vec2 p = (v_uv - center) * vec2(aspect, 1.0);
    float r = length(p);
    float radius = aspect < 1.0 ? 0.292 : 0.366;
    vec2 q = p / radius;
    vec3 c = vec3(0.002, 0.008, 0.012);
    c += vec3(0.006, 0.032, 0.033) * exp(-3.2 * r);
    c += vec3(0.012, 0.055, 0.052) * pow(max(0.0, 1.0 - abs(p.y + p.x * 0.42 + 0.13)), 13.0)
         * (0.25 + 0.75 * fbm(p * 6.0));
    vec2 sky = v_uv * vec2(aspect, 1.0) * 175.0;
    vec2 cell = floor(sky);
    vec2 jitter = vec2(hash(cell), hash(cell + 28.6)) * 0.64 + 0.18;
    float star = (1.0 - smoothstep(0.015, 0.19, length(fract(sky) - jitter))) * step(0.973, hash(cell + 17.0));
    c += vec3(0.36, 0.63, 0.69) * star * (0.10 + 0.51 * hash(cell + 15.0));
    float ring = orbitLine(p, radius * 1.39) + orbitLine(p, radius * 1.58) * 0.55;
    float transfer = orbitLine(p + vec2(0.18, 0.0), radius * 1.92);
    c += vec3(0.044, 0.17, 0.157) * transfer * smoothstep(-0.06, 0.2, -p.x) * 0.55;
    vec2 lightDir = normalize(vec2(-0.52, 0.82));
    float side = clamp(dot(q / max(length(q), 0.001), lightDir) * 0.5 + 0.5, 0.0, 1.0);
    c += vec3(0.09, 0.38, 0.35) * ring * (0.38 + side * 0.30);
    float halo = exp(-max(0.0, r - radius) * 63.0);
    c += vec3(0.015, 0.17, 0.14) * halo * side * side;
    if (r < radius) {
        vec3 n = vec3(q, sqrt(max(0.0, 1.0 - dot(q,q))));
        vec3 light = normalize(vec3(lightDir, 0.64));
        float sun = max(0.0, dot(n, light));
        vec2 map = vec2(atan(n.x, n.z), asin(clamp(n.y, -1.0, 1.0)));
        map.x += orbit.x * 0.11;
        float field = fbm(map * 4.2 + vec2(fbm(map * 3.0), fbm(map * 5.0 + 1.5)) * 2.2);
        float grain = fbm(map * 19.0 + 13.0);
        float cloud = smoothstep(0.49, 0.67, field + grain * 0.14);
        float detail = fbm(map * 13.0 + vec2(field * 3.2, 0.0));
        float rim = pow(1.0 - n.z, 3.5);
        vec3 ocean = mix(vec3(0.004, 0.033, 0.045), vec3(0.025, 0.18, 0.17), detail);
        vec3 ground = mix(ocean, vec3(0.51, 0.71, 0.68) * (0.49 + grain * 0.49), cloud);
        float glint = pow(max(0.0, dot(n, normalize(light + vec3(0, 0, 1)))), 31.0);
        ground += vec3(0.16, 0.44, 0.40) * glint * (1.0 - cloud);
        if (orbit.y > 0.5 && orbit.y < 1.5) {
            float heat = smoothstep(0.23, 0.80, detail * 0.60 + field * 0.55);
            ground = mix(vec3(0.035, 0.041, 0.15), vec3(0.84, 0.34, 0.10), heat);
            ground += vec3(0.66, 0.36, 0.13) * smoothstep(0.48, 0.7, heat);
        } else if (orbit.y >= 1.5) {
            float band = sin(map.y * 43.0 + 9.0 * field + map.x * 8.0 - orbit.x * 1.75);
            ground = ocean * 0.74 + vec3(0.11, 0.70, 0.55) * pow(max(band, 0.0), 14.0) * detail;
        }
        c = ground * (0.064 + 0.94 * pow(sun, 0.72))
            + vec3(0.03, 0.50, 0.45) * rim * (0.24 + side * 0.69);
        c += vec3(0.08, 0.31, 0.27) * ring * smoothstep(-0.006, 0.014, p.y - 0.6 * p.x) * 0.31;
    }
    vec2 crosshair = abs(p - vec2(radius * 0.66, radius * 0.34));
    float cross = max((1.0 - smoothstep(.001,.002,crosshair.x))*step(crosshair.y,.016),
                      (1.0 - smoothstep(.001,.002,crosshair.y))*step(crosshair.x,.016));
    c += cross * vec3(.08,.43,.38);
    // Static sub-code-value noise softens RGBA8 bands without changing with time.
    c += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
    cc_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

const composite = `precision highp float;
in highp vec2 v_uv;
uniform sampler2D childTexture;
out vec4 cc_FragColor;
${encode}
void main() { cc_FragColor = vec4(encode(texture(childTexture, v_uv).rgb), 1.0); }`;

export function makeEffect(kind: 'backdrop' | 'composite'): EffectAsset {
    // Borrow the tested native quad layout from E09. This demo intentionally selects WebGL2.
    const definition = JSON.parse(JSON.stringify(glassEffectDefinition));
    const name = 'air-liquid-hud-' + kind;
    const { passes } = definition.techniques[0];
    const shader = definition.shaders[0];
    definition.name = name;
    shader.name = name;
    passes[0].program = name;
    delete shader.hash;
    shader.glsl3.vert = replaceExactly(
        shader.glsl3.vert,
        'vec4(a_position.xy, 0.0, 1.0)',
        'cc_matViewProj * cc_matWorld * vec4(a_position, 1.0)',
    );
    shader.glsl3.frag = kind === 'backdrop' ? backdrop : composite;
    shader.defines = [];
    shader.blocks = [];
    passes[0].properties = {};
    if (kind === 'backdrop') {
        shader.samplerTextures = [];
        shader.blocks = [
            {
                name: 'Constants',
                defines: [],
                binding: 0,
                stageFlags: 16,
                members: [{ name: 'orbit', type: gfx.Type.FLOAT4, count: 1 }],
            },
        ];
        passes[0].properties = { orbit: { value: [0, 0, 1, 0] } };
    }
    const effect = Object.assign(new EffectAsset(), definition);
    effect.addRef();
    effect.onLoaded();
    return effect;
}

export function makeMaterial(effect: EffectAsset): Material {
    const material = new Material();
    material.initialize({
        effectAsset: effect,
        states: {
            rasterizerState: { cullMode: gfx.CullMode.NONE },
            depthStencilState: { depthTest: false, depthWrite: false },
            blendState: { targets: [{ blend: false }] },
        },
    });
    material.addRef();
    return material;
}
