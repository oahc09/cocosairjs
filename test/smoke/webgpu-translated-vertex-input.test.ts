import { Attribute, Format } from '../../src/cocos/gfx';
import { filterTranslatedWebGPUAttributes } from '../../src/cocos/gfx/webgpu/webgpu-shader';

const inputs = [
    new Attribute('a_position', Format.RGB32F, false, 0, false, 0),
    new Attribute('a_normal', Format.RGB32F, false, 0, false, 1),
    new Attribute('a_texCoord', Format.RG32F, false, 0, false, 2),
    new Attribute('a_tangent', Format.RGBA32F, false, 0, false, 3),
    new Attribute('a_joints', Format.RGBA32UI, false, 0, false, 4),
    new Attribute('a_weights', Format.RGBA32F, false, 0, false, 5),
    new Attribute('a_texCoord1', Format.RG32F, false, 0, false, 18),
];

test('real compiled skin entry with integer-joint interpolation drops only inactive UV metadata', () => {
    // Byte-for-byte input declaration from frozen native pure-skin RED.
    const source =
        '@vertex\nfn main(@location(4) @interpolate(flat) a_joints_param : vec4<u32>, @location(5) a_weights_param : vec4<f32>, @location(0) a_position_param : vec3<f32>, @location(1) a_normal_param : vec3<f32>, @location(3) a_tangent_param : vec4<f32>, @location(2) a_texCoord_param : vec2<f32>) -> Out {}';
    const before = inputs.slice();
    expect(filterTranslatedWebGPUAttributes(inputs, source)).toEqual(before.slice(0, 6));
    expect(inputs).toEqual(before);
});

test.each([
    ['@location(4) @interpolate(flat, either) j: vec4<u32>, @location(0) p: vec3<f32>,', [0, 4]],
    ['@interpolate(flat, first) @location(4) j: vec4<u32>, @builtin(vertex_index) i: u32', [4]],
    ['@location(18) uv: vec2<f32>, @location(0) p: vec3<f32>', [0, 18]],
    ['@location(1) n: vec3<f32>, @location(5) w: vec4<f32>', [1, 5]],
    ['@builtin(vertex_index) i: u32', []],
    ['', []],
])('filters known direct parameter list: %s', (parameters, locations) => {
    const result = filterTranslatedWebGPUAttributes(inputs, `@vertex fn main(${parameters}) -> Out {}`);
    expect(result.map((x) => x.location)).toEqual(locations);
});

test.each([
    'input: VertexInput',
    '@location(0) p: vec3<f32>, input: VertexInput',
    '@location(0) @unknown(1, 2) p: vec3<f32>',
    '@location(4) @interpolate(unknown) j: vec4<u32>',
    '@location(4) @interpolate(flat) @interpolate(flat) j: vec4<u32>',
    '@location(0) @builtin(vertex_index) p: vec3<f32>',
    '@location(50) unknown: f32',
    '@location(0) p: vec3<f32>, @location(0) q: vec3<f32>',
    '@location(0) p: vec3<f32>,, @location(1) n: vec3<f32>',
    '@location(0) p:',
    '@location(0) @interpolate(flat, either p: vec3<f32>',
])('preserves unknown/malformed interface unchanged: %s', (parameters) => {
    expect(filterTranslatedWebGPUAttributes(inputs, `@vertex fn main(${parameters}) -> Out {}`)).toBe(inputs);
});
