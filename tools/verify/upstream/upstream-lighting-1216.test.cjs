'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { gridData, trace, VoxelProbeBaker } = require('./upstream-voxel-probe-reference.cjs');
const SH = require('./upstream-probe-sh-reference.js');
const { TemporalUpscaleReference } = require('./upstream-taau-reference.cjs');
const near = (a, b, epsilon) => assert.ok(Math.abs(a - b) <= epsilon, `${a} != ${b} (tol ${epsilon})`);
const values = (n, v) => new Float32Array(n).fill(v);
test('DDA handles axes, negative boundary, corner ties, and first hit', () => {
    // x-major indices, 3x3x1; (1,0) is touched only at a corner by the diagonal.
    const solid = new Uint8Array(9);
    solid[1] = solid[4] = solid[8] = 1;
    const g = gridData([3, 3, 1], solid, values(27, 0));
    assert.equal(trace(g, [0.5, 0.5, 0.5], [1, 0, 0]), 1);
    assert.equal(trace(g, [0.5, 0.5, 0.5], [1, 1, 0]), 4);
    assert.equal(trace(g, [2, 1.5, 0.5], [-1, 0, 0]), 4);
    assert.equal(trace(g, [0.5, 0.5, 0.5], [-1, 0, 0]), -1);
    assert.throws(() => trace(g, [1.5, 0.5, 0.5], [1, 0, 0]), /VOXEL_PROBE/);
    assert.throws(() => trace(g, [0.5, 0.5, 0.5], [0, 0, 0]), /VOXEL_DIRECTION/);
    // only edge voxel, not diagonal cell: no spurious hit when crossing x/y together.
    solid[4] = solid[8] = 0;
    const corner = gridData([3, 3, 1], solid, values(27, 0));
    assert.equal(trace(corner, [0.5, 0.5, 0.5], [1, 1, 0]), -1);
});
test('progressive bounded bake equals single-step; constant sky receives L2 SH and real Cocos packing', () => {
    const config = {
        size: [3, 3, 3],
        solid: new Uint8Array(27),
        radiance: values(81, 0),
        probes: [
            [1.5, 1.5, 1.5],
            [0.5, 0.5, 0.5],
        ],
        sky: [0.25, 0.5, 1],
        samples: 128,
    };
    const a = new VoxelProbeBaker(config),
        b = new VoxelProbeBaker(config);
    assert.throws(() => a.result(), /INCOMPLETE/);
    assert.deepEqual(a.step(1), { rays: 1, total: 256, done: false });
    while (!a.step(17).done) {}
    assert.equal(b.step(256).done, true);
    assert.deepEqual(a.result(), b.result());
    const [{ radianceSH, packedCocos }] = a.result();
    assert.equal(packedCocos.length, 28);
    config.sky.forEach((v, c) => near(radianceSH[0][c], v * Math.sqrt(4 * Math.PI), 1e-12));
    for (const dir of [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, -1],
        [1, -2, 3],
    ]) {
        SH.evaluateCocosUBO(packedCocos, dir).forEach((v, c) => near(v, config.sky[c], 0.015));
    }
});
test('opaque black voxels block sky while bright voxel radiance contributes; input capture is isolated', () => {
    const solid = new Uint8Array(27).fill(1);
    solid[13] = 0;
    const config = { size: [3, 3, 3], solid, radiance: values(81, 0), probes: [[1.5, 1.5, 1.5]], sky: [1, 1, 1] };
    const black = new VoxelProbeBaker(config);
    config.radiance.fill(1);
    const bright = new VoxelProbeBaker(config);
    black.step(128);
    bright.step(128);
    assert.ok(black.result()[0].packedCocos.every((v) => v === 0));
    near(SH.evaluateCocosUBO(bright.result()[0].packedCocos, [0, 1, 0])[0], 1, 0.015);
    assert.throws(() => gridData([1, 1, 1], [2], [0, 0, 0]), /VOXEL_CONTENT/);
    assert.throws(() => new VoxelProbeBaker({ ...config, probes: [[-1, 0, 0]] }), /VOXEL_PROBE/);
});
function input(width, height, c = 0.5, d = 2, extra = {}) {
    return {
        width,
        height,
        color: values(width * height * 3, c),
        depth: values(width * height, d),
        motion: values(width * height * 2, 0),
        ...extra,
    };
}
test('50/67/100% inputs preserve constant linear light; no feedback on first frame or scale change', () => {
    const t = new TemporalUpscaleReference(6, 6);
    for (const scale of [3, 4, 6]) {
        const a = t.render(input(scale, scale, 1.2, 2, { jitter: [-0.5, 0.5] }));
        assert.equal(a.accepted, 0);
        a.color.forEach((v) => near(v, 1.2, 1e-6));
        const b = t.render(input(scale, scale, 1.2, 2, { jitter: [0.5, -0.5] }));
        assert.equal(b.accepted, 36);
        b.color.forEach((v) => near(v, 1.2, 1e-6));
    }
});
test('history targets alternate without copy; camera cut, depth change, invalid depth and offscreen reject', () => {
    const t = new TemporalUpscaleReference(6, 6);
    const a = t.render(input(3, 3)),
        b = t.render(input(3, 3)),
        c = t.render(input(3, 3));
    assert.notEqual(a.color.buffer, b.color.buffer);
    assert.equal(a.color.buffer, c.color.buffer);
    assert.equal(a.depth.buffer, c.depth.buffer);
    assert.equal(c.accepted, 36);
    assert.equal(t.render(input(3, 3, 0.7, 4)).accepted, 0);
    assert.equal(t.render(input(3, 3, 0.7, 4, { cameraCut: true })).accepted, 0);
    assert.equal(t.render(input(3, 3, 0.7, 4, { motion: values(18, 1) })).accepted, 0);
    assert.equal(t.render(input(3, 3, 0.7, 0)).accepted, 0);
    assert.equal(t.render(input(3, 3, 0.7, 4)).accepted, 0);
    t.reset();
    assert.equal(t.render(input(3, 3, 0.7, 4)).accepted, 0);
});
test('reconstruction excludes different-depth colors and history clips without out-of-bounds reads', () => {
    const t = new TemporalUpscaleReference(4, 2, 0);
    t.render(input(2, 1, 0.8, 2));
    const v = input(2, 1, 0, 2);
    v.color.set([1, 0, 0, 0, 1, 0]);
    v.depth[1] = 4;
    const out = t.render(v);
    assert.equal(out.accepted, 4);
    for (let y = 0; y < 2; y++)
        for (let x = 0; x < 4; x++) {
            assert.deepEqual(
                Array.from(out.color.subarray((y * 4 + x) * 3, (y * 4 + x) * 3 + 3)),
                x < 2 ? [1, 0, 0] : [0, 1, 0],
            );
        }
    assert.throws(() => t.render(input(2, 1, 0.5, 2, { jitter: [0, NaN] })), /TAAU_JITTER/);
    assert.throws(() => t.render(input(2, 1, 0.5, 2, { color: out.color.subarray(0, 6) })), /TAAU_ALIAS/);
});
