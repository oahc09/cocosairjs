import { matchesSkinMotionPose } from '../../src/air/builtin/taa-auto-rigid-motion';

const pose = {
    palette: {} as GPUBuffer,
    paletteOffset: 256,
    paletteSize: 1440,
    vertexBuffer: {} as GPUBuffer,
    indexBuffer: {} as GPUBuffer,
    drawSignature: 'mapped indexed geometry',
    jointOffset: 24,
    weightOffset: 40,
};

test('same native palette binding and mapped IA allow history, not same object alone', () => {
    expect(matchesSkinMotionPose(pose, { ...pose })).toBe(true);
    expect(matchesSkinMotionPose(undefined, undefined)).toBe(true);
});

test.each([
    { palette: {} as GPUBuffer },
    { paletteOffset: 0 },
    { paletteSize: 2880 },
    { vertexBuffer: {} as GPUBuffer },
    { indexBuffer: {} as GPUBuffer },
    { indexBuffer: undefined },
    { jointOffset: 12 },
    { weightOffset: 32 },
    { drawSignature: 'different joint-mapped IA range' },
])('joint palette or native geometry incarnation changes invalidate history: %p', (change) => {
    expect(matchesSkinMotionPose(pose, { ...pose, ...change })).toBe(false);
});
test('native skin entering or leaving history cannot reuse a stale snapshot', () => {
    expect(matchesSkinMotionPose(pose, undefined)).toBe(false);
    expect(matchesSkinMotionPose(undefined, pose)).toBe(false);
});
