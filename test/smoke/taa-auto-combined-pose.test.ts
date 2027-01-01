import { matchesDeformationMotionPose } from '../../src/air/builtin/taa-auto-rigid-motion';

const geometry = {
    vertexBuffer: {} as GPUBuffer,
    indexBuffer: {} as GPUBuffer,
    drawSignature: 'same mapped geometry',
};
const morph = {
    ...geometry,
    texture: {} as GPUTexture,
    vertices: 3,
    weights: new Float32Array([0]),
};
const skin = {
    ...geometry,
    palette: {} as GPUBuffer,
    paletteOffset: 0,
    paletteSize: 1440,
    jointOffset: 24,
    weightOffset: 40,
};
test('both independent previous pose identities must match the combined draw', () => {
    const currentMorph = { ...morph, weights: new Float32Array([1]) };
    expect(matchesDeformationMotionPose(morph, currentMorph, skin, { ...skin })).toBe(true);
    expect(matchesDeformationMotionPose(morph, currentMorph, skin, { ...skin, palette: {} as GPUBuffer })).toBe(false);
    expect(matchesDeformationMotionPose(morph, { ...currentMorph, texture: {} as GPUTexture }, skin, skin)).toBe(false);
    expect(matchesDeformationMotionPose(morph, currentMorph, undefined, skin)).toBe(false);
    expect(matchesDeformationMotionPose(undefined, currentMorph, skin, skin)).toBe(false);
    expect(matchesDeformationMotionPose(morph, undefined, skin, skin)).toBe(false);
    expect(matchesDeformationMotionPose(morph, currentMorph, skin, undefined)).toBe(false);
});
test('pure skin, morph and rigid pose matching remain valid', () => {
    expect(matchesDeformationMotionPose(undefined, undefined, skin, skin)).toBe(true);
    expect(matchesDeformationMotionPose(morph, morph, undefined, undefined)).toBe(true);
    expect(matchesDeformationMotionPose(undefined, undefined, undefined, undefined)).toBe(true);
});
