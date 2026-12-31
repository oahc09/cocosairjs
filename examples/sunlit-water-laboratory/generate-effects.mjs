import { readFileSync, writeFileSync } from 'node:fs';
import { buildEffectJson } from '../../tools/build/effect-json.mjs';
const read = (name) => readFileSync(new URL('shaders/' + name + '.glsl', import.meta.url), 'utf8');
const matrix = (name) => ({ name, type: 'mat4', value: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }),
    uniform = (name, value = [0, 0, 0, 0]) => ({ name, type: 'vec4', value }),
    vary = (name, type) => ({ name, type }),
    sampler = (name) => ({ name, type: 'sampler2D', value: 'black' }),
    wave = read('wave');
const definitions = [
    {
        id: 'water',
        varyings: [
            vary('waterPosition', 'vec3'),
            vary('waterNormal', 'vec3'),
            vary('reflectedClip', 'vec4'),
            vary('refractedClip', 'vec4'),
        ],
        uniforms: [
            uniform('wave'),
            uniform('impact'),
            uniform('eye'),
            uniform('channels', [1, 1, 0, 0]),
            uniform('optics', [0.035, 1, 0, 1]),
            matrix('reflectionVP'),
            matrix('refractionVP'),
        ],
        samplers: [sampler('reflectionMap'), sampler('refractionMap')],
    },
    { id: 'caustic', varyings: [vary('focus', 'float')], uniforms: [uniform('wave'), uniform('impact')], samplers: [] },
    {
        id: 'caustic-additive',
        source: 'caustic',
        varyings: [vary('focus', 'float')],
        uniforms: [uniform('wave'), uniform('impact')],
        samplers: [],
    },
    {
        id: 'floor',
        varyings: [vary('p', 'vec3'), vary('lightClip', 'vec4')],
        uniforms: [matrix('causticVP'), uniform('settings', [1, 1, 0, 0])],
        samplers: [sampler('causticMap')],
    },
];
for (const { id, source = id, ...entry } of definitions) {
    const effect = buildEffectJson({
        name: 'air-sunlit-lab-' + id,
        customPipeline: true,
        attributes: [{ name: 'a_position', type: 'vec3', location: 0 }],
        ...entry,
        vertex: read(source + '.vert').replace('/* WAVE */', wave),
        fragment: read(source + '.frag'),
    });
    if (source === 'caustic') {
        const pass = effect.techniques[0].passes[0];
        pass.depthStencilState.depthTest = false;
        pass.depthStencilState.depthWrite = false;
        if (id === 'caustic-additive') {
            // One + One: distinct rays landing on the same receiver add irradiance.
            // The source is a positive focused-light estimate; do not overdraw by replacement.
            pass.blendState.targets = [
                {
                    blend: true,
                    blendSrc: 1,
                    blendDst: 1,
                    blendEq: 0,
                    blendSrcAlpha: 1,
                    blendDstAlpha: 0,
                    blendAlphaEq: 0,
                    blendColorMask: 15,
                },
            ];
        }
    }
    writeFileSync(new URL(id + '.effect.json', import.meta.url), JSON.stringify(effect, null, 2) + '\n');
}
