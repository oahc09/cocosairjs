import { packAnimationAtlas, AirJointAnimationClip } from '../../src/air/animation/animation-atlas';

const triangle = [0, 0, 0, 1, 0, 0, 0, 1, 0];
const translate = (x: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1];
function skin(): AirJointAnimationClip {
    return {
        kind: 'skin',
        frameCount: 2,
        duration: 1,
        positions: new Float32Array(triangle),
        joints: new Uint16Array([0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0]),
        weights: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0.5, 0.5, 0, 0]),
        jointMatrices: new Float32Array([...translate(0), ...translate(0), ...translate(-3), ...translate(2)]),
    };
}

test('VAT addresses cross atlas rows, including a padded row, and bound every frame', () => {
    const clip = {
        kind: 'vat' as const,
        positions: new Float32Array([...triangle, 0, 0, 1, 1, 0, 2, 0, 1, 3]),
        frameCount: 2,
        duration: 1,
    };
    const atlas = packAnimationAtlas(clip, 4, 128);
    expect([atlas.width, atlas.height, atlas.stride]).toEqual([4, 2, 3]);
    expect([...atlas.data.slice(16, 24)]).toEqual([1, 0, 2, 0, 0, 1, 3, 0]);
    expect(atlas.maxPos.z).toBe(3);
    expect(() => packAnimationAtlas(clip, 4, 127)).toThrow(/budget/);
    expect(() => packAnimationAtlas(clip, 2, 128)).toThrow(/texture size/);
    clip.positions[0] = NaN;
    expect(() => packAnimationAtlas(clip, 4, 128)).toThrow(/non-finite/);
});

test('skin atlas packs three affine rows per joint and bounds all weighted poses', () => {
    const clip = skin();
    const atlas = packAnimationAtlas(clip, 4, 192);
    expect([atlas.width, atlas.height, atlas.stride]).toEqual([4, 3, 6]);
    expect([...atlas.data.slice(24, 36)]).toEqual([1, 0, 0, -3, 0, 1, 0, 0, 0, 0, 1, 0]);
    expect([atlas.minPos.x, atlas.maxPos.x]).toEqual([-3, 3]);
    clip.weights[0] = 0.01;
    expect(() => packAnimationAtlas(clip, 4, 192)).toThrow(/sum/);
    clip.weights[0] = 1;
    clip.joints[0] = 2;
    expect(() => packAnimationAtlas(clip, 4, 192)).toThrow(/influence/);
    clip.joints[0] = 0;
    clip.jointMatrices[3] = 1;
    expect(() => packAnimationAtlas(clip, 4, 192)).toThrow(/affine/);
});
