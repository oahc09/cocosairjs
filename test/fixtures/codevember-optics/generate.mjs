import { readFileSync, writeFileSync } from 'node:fs';
import { buildEffectJson } from '../../../tools/build/effect-json.mjs';
const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8');
const json = buildEffectJson({
    name: 'air-codevember-optics-control',
    attributes: [{ name: 'a_position', type: 'vec3', location: 0 }],
    uniforms: [
        { name: 'dimensions', type: 'vec4', value: [960, 640, 0, 2.25] },
        { name: 'planes', type: 'vec4', value: [0.1, 10, 1.5, 30] },
    ],
    samplers: ['sceneColor', 'sceneDepth'].map((name) => ({ name, type: 'sampler2D', value: 'black' })),
    vertex: read('optics.vert.glsl'),
    fragment: read('../../../examples/shared/depth-dielectric-optics.glsl') + '\n' + read('optics.frag.glsl'),
});
json.techniques[0].passes[0].depthStencilState = { depthTest: false, depthWrite: false };
writeFileSync(new URL('optics.effect.json', import.meta.url), JSON.stringify(json, null, 2) + '\n');
