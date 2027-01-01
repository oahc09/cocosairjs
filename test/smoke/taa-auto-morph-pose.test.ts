import { matchesMorphMotionPose } from '../../src/air/builtin/taa-auto-rigid-motion';

const texture = {} as GPUTexture;
const vertexBuffer = {} as GPUBuffer;
const indexBuffer = {} as GPUBuffer;
const pose = {
    texture,
    weights: new Float32Array([0, -0.2]),
    vertices: 3,
    vertexBuffer,
    indexBuffer,
    drawSignature: 'indexed geometry incarnation',
};

test('actual weight changes preserve identity for temporal matching', () => {
    expect(matchesMorphMotionPose(pose, { ...pose, weights: new Float32Array([1, 0.7]) })).toBe(true);
    expect(matchesMorphMotionPose(undefined, undefined)).toBe(true);
});

test.each([
    { texture: {} as GPUTexture },
    { vertices: 6 },
    { weights: new Float32Array([1]) },
    { vertexBuffer: {} as GPUBuffer },
    { indexBuffer: {} as GPUBuffer },
    { indexBuffer: undefined },
    { drawSignature: 'different topology/range' },
])('different native geometry or target layout invalidates previous pose: %p', (change) => {
    expect(matchesMorphMotionPose(pose, { ...pose, ...change })).toBe(false);
});

test('switching into or out of deformation invalidates the previous pose', () => {
    expect(matchesMorphMotionPose(pose, undefined)).toBe(false);
    expect(matchesMorphMotionPose(undefined, pose)).toBe(false);
});
