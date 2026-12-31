import { effects } from '../../src/air/builtin/builtin-effects';
import { glsl4 } from '../../src/air/builtin/builtin-glsl4';
import { regularizeGraphicsDistanceAA, graphicsDistanceShaderHash } from '../../src/air/builtin/graphics-distance-aa';
test('only builtin GLSL4 derivative is regularized without altering frozen source or vertex shader', () => {
    const i = effects.findIndex((x) => x.name === 'builtin-graphics'),
        source = glsl4[i][0],
        patched = regularizeGraphicsDistanceAA(source);
    expect(source.frag).toContain('float aa = fwidth(v_dist);');
    expect(patched.frag).toEqual(
        source.frag.replace('float aa = fwidth(v_dist);', 'float aa = max(fwidth(v_dist), 1e-6);'),
    );
    expect(patched.vert).toBe(source.vert);
    expect(source.frag).not.toContain('max(fwidth(v_dist)');
    expect(graphicsDistanceShaderHash(patched)).toEqual(
        graphicsDistanceShaderHash(regularizeGraphicsDistanceAA(source)),
    );
    expect(graphicsDistanceShaderHash(patched)).not.toEqual(graphicsDistanceShaderHash(source));
    expect(regularizeGraphicsDistanceAA(patched)).toBe(patched);
});
test('strictly positive derivative avoids equal smoothstep edges while keeping ordinary stroke width', () => {
    for (const aa of [0, 0.01, 0.25, 1]) {
        const fixed = Math.max(aa, 1e-6);
        expect(fixed).toBeGreaterThan(0);
        if (aa > 0) expect(fixed).toBe(aa);
        const smooth = (x: number) => {
            const t = Math.min(1, Math.max(0, (x + fixed) / fixed));
            return t * t * (3 - 2 * t);
        };
        expect(1 - smooth(-1)).toBe(1);
        expect(1 - smooth(0)).toBe(0);
    }
});
