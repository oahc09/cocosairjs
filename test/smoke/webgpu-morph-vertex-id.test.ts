import { Attribute, Format, ShaderInfo, ShaderStage, ShaderStageFlagBit } from '../../src/cocos/gfx';
import { webGPUShaderAttributes } from '../../src/cocos/gfx/webgpu/webgpu-shader';

const position = new Attribute('a_position', Format.RGB32F, false, 0, false, 0);
const legacyId = new Attribute('a_vertexId', Format.R32F, false, 1, false, 16);
const custom = new Attribute('a_custom', Format.R32F, false, 1, false, 3);
function info(source: string, entry?: string) {
    return new ShaderInfo(
        'morph',
        [new ShaderStage(ShaderStageFlagBit.VERTEX, source, entry)],
        [position, legacyId, custom],
    );
}
test('native GLSL4 vertex index drops only stale emulated attribute without mutating shared template', () => {
    const s = info('int getVertexId(){return gl_VertexIndex;}');
    expect(webGPUShaderAttributes(s)).toEqual([position, custom]);
    expect(s.attributes).toEqual([position, legacyId, custom]);
});
test.each([
    [
        'legacy explicit vertex ID',
        'layout(location=16) in float a_vertexId; int id(){return int(a_vertexId);}',
        undefined,
    ],
    [
        'explicit custom vertex ID plus native builtin',
        'layout(location=16) in float a_vertexId; int id(){return gl_VertexIndex+int(a_vertexId);}',
        undefined,
    ],
    ['no native vertex ID', 'void main(){gl_Position=vec4(0.0);}', undefined],
    [
        'native WGSL even with similarly named token',
        '@vertex fn main(@location(16) gl_VertexIndex:f32)->@builtin(position) vec4f{return vec4f(gl_VertexIndex);}',
        'main',
    ],
])('preserves %s interface', (_label, source, entry) => {
    const s = info(source, entry);
    expect(webGPUShaderAttributes(s)).toBe(s.attributes);
});
