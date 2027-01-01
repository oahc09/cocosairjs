import { matchesSkinMotionPose, matchesDeformationMotionPose } from '../../src/air/builtin/taa-auto-rigid-motion';

const geometry = {
    paletteOffset: 0,
    paletteSize: 256 * 3 * 16,
    vertexBuffer: {} as GPUBuffer,
    indexBuffer: {} as GPUBuffer,
    drawSignature: 'actual native mapped geometry, slot255',
    jointOffset: 24,
    weightOffset: 40,
};
const pose = { ...geometry, texture: {} as GPUTexture };
test('same live float texture resource reuses only its own prior palette history', () => {
    expect(matchesSkinMotionPose(pose, { ...pose })).toBe(true);
    expect(matchesDeformationMotionPose(undefined, undefined, pose, pose)).toBe(true);
});
test.each([
    { texture: {} as GPUTexture },
    { paletteSize: 1440 },
    { vertexBuffer: {} as GPUBuffer },
    { indexBuffer: {} as GPUBuffer },
    { jointOffset: 12 },
    { weightOffset: 32 },
    { drawSignature: 'different mapped geometry' },
])('texture or mapped IA changes invalidate actual prior: %p', (change) => {
    expect(matchesSkinMotionPose(pose, { ...pose, ...change })).toBe(false);
});
test('even equal-sized UBO and float texture are distinct history transports', () => {
    const ubo = { ...geometry, palette: {} as GPUBuffer };
    expect(matchesSkinMotionPose(pose, ubo)).toBe(false);
    expect(matchesSkinMotionPose(ubo, pose)).toBe(false);
    expect(matchesSkinMotionPose(undefined, pose)).toBe(false);
    expect(matchesSkinMotionPose(pose, undefined)).toBe(false);
});
