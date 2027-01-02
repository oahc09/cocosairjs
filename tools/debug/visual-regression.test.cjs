const test = require('node:test');
const assert = require('node:assert/strict');
const { PNG } = require('pngjs');
const { comparePng } = require('./visual-regression.cjs');

test('RGBA thresholds and ROI use actual pixel coordinates', () => {
    const image = new PNG({ width: 2, height: 2 });
    const baseline = PNG.sync.write(image);
    image.data[15] = 7;
    const actual = PNG.sync.write(image);
    const result = comparePng(baseline, actual);
    assert.equal(result.passed, false);
    assert.deepEqual(result.firstDifference, { x: 1, y: 1 });
    assert.equal(result.changedRatio, 0.25);
    assert.equal(comparePng(baseline, actual, { tolerance: 7 }).passed, true);
    assert.equal(comparePng(baseline, actual, { maxChangedRatio: 0.25 }).passed, true);
    assert.equal(comparePng(baseline, actual, { roi: { x: 0, y: 0, width: 1, height: 2 } }).passed, true);
    assert.throws(() => comparePng(baseline, actual, { roi: { x: 1, y: 0, width: 2, height: 2 } }), /ROI/);
    assert.throws(() => comparePng(baseline, PNG.sync.write(new PNG({ width: 1, height: 1 }))), /dimensions/);
});
