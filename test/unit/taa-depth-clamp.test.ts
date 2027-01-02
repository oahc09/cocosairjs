import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { airWebGL2DOFFragment } from '../../src/air/builtin/dof-depth-phase';
import { airWebGL2TAAFragment } from '../../src/air/builtin/taa-depth-clamp';

const effectName = 'pipeline/post-process/taa';
const stockEffects = JSON.parse(
    readFileSync(resolve(__dirname, '../../vendor/builtin-source/generated/custom-effects.json'), 'utf8'),
);
const [shader] = stockEffects.find(({ name }: { name: string }) => name === effectName).shaders;
const source: string = shader.glsl3.frag;
const apply = (frag: string, name = effectName, program = shader.name, hash = shader.hash) =>
    airWebGL2TAAFragment(name, program, hash, frag);

test('the frozen WebGL2 TAA variant adds current-depth clipping without changing its shader interface', () => {
    const changed = apply(source);
    const a = source.indexOf('vec2 getVelocity(');
    const z = source.indexOf('vec4 colorMin, colorMax;');
    expect(changed.startsWith(source.slice(0, a))).toBe(true);
    const main = source.indexOf('void main () {');
    expect(changed).toContain(source.slice(z, main));
    expect(
        changed.endsWith(
            source
                .slice(main + 'void main () {'.length)
                .replace(
                    'mask = texture(motionMaskTex, v_uv);',
                    'if (taaParams1.w >= 0.0) mask = texture(motionMaskTex, v_uv);',
                ),
        ),
    ).toBe(true);
    expect(changed).toContain('taaRigidReject(scaledUnjittedUV, historyUV)');
    expect(changed).toContain('texelFetch(motionMaskTex, ivec2(8 + i, 0), 0)');
    expect(changed).toContain('taaParams1.w > 0.5');
    expect(changed).toContain('texelFetch(inputTexture, ivec2(gl_FragCoord.xy), 0)');
    expect(changed).toContain('changed ? blended : texture(taaPrevTexture, v_uv)');
    expect(changed).toContain('texelFetch(depthTex');
    expect(changed).toContain('cc_matProjInv');
    expect(changed).not.toContain('abs(worldPos.x)');
    expect(changed).not.toContain('getVelocity(');
    expect(changed).toContain('taaHistoryUV(scaledUnjittedUV, uv, historyUV)');
    expect(changed).toContain('taaSampleTex(taaPrevTexture, historyUV)');
    expect(changed).not.toContain('depth >= 1.');
    expect(changed).toContain('return vec4(resultColor, color.a)');
    expect(changed.match(/uniform [^;]+;/g)).toEqual(source.match(/uniform [^;]+;/g));
});

test('application replacements and unknown stock compiler fragments retain their original source', () => {
    expect(apply(source, 'custom/taa')).toBe(source);
    expect(apply(source, effectName, 'custom|vs|fs')).toBe(source);
    expect(apply(source, effectName, shader.name, shader.hash + 1)).toBe(source);
    const unknown = source.replace('void minmax(', 'void range(');
    expect(apply(unknown)).toBe(unknown);
    const changedLookup = source.replace('uv + velocity', 'uv + velocity * 2.');
    expect(apply(changedLookup)).toBe(changedLookup);
    const changedVelocity = source.replace('vec2 getVelocity(', 'vec2 velocityOverride(');
    expect(apply(changedVelocity)).toBe(changedVelocity);
    const changedMain = source.replace('void main ()', 'void main()');
    expect(apply(changedMain)).toBe(changedMain);
});

test('stock CoC derives a phase-aligned WebGL2 variant without changing its material interface', () => {
    const name = 'pipeline/post-process/dof';
    const [coc, prefilter] = stockEffects.find(({ name: entry }: { name: string }) => entry === name).shaders;
    const frag = coc.glsl3.frag;
    const aligned = airWebGL2DOFFragment(name, coc.name, coc.hash, frag);
    expect(aligned).toContain('if (cocParams.w > 0.5)');
    expect(aligned).toContain('fixUV(v_uv + mainTexTexelSize.xy)');
    expect(aligned).toContain('texelFetch(DepthTex, px, 0)');
    expect(aligned).toContain('depth = GetLinearDepth(v_uv)');
    expect(aligned.match(/uniform [^;]+;/g)).toEqual(frag.match(/uniform [^;]+;/g));
    expect(airWebGL2DOFFragment(name, coc.name, coc.hash + 1, frag)).toBe(frag);
    expect(airWebGL2DOFFragment(name, prefilter.name, prefilter.hash, frag)).toBe(frag);
    const ambiguous = frag + 'float depth = GetLinearDepth(v_uv);';
    expect(airWebGL2DOFFragment(name, coc.name, coc.hash, ambiguous)).toBe(ambiguous);
});
