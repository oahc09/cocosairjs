const test = require('node:test');
const assert = require('node:assert/strict');
const { distributionFailures } = require('./verify-licenses.cjs');
const decisions = require('../../docs/license-decisions.json').decisions;

const PAL = '@cocos/engine-pal (src/pal/** 原始字节)';
const SPARK = 'spark-rs WASM 与 wasm-bindgen glue';

test('repository scope passes only through the recorded owner decision on PAL history', () => {
    assert.deepEqual(distributionFailures(decisions, 'repository'), []);
    for (const change of [
        { disposition: 'pending-license-grant' },
        { decidedBy: undefined },
        { recorded: undefined },
    ]) {
        const copy = JSON.parse(JSON.stringify(decisions));
        Object.assign(copy[PAL].historyAuthorization, change);
        assert.match(distributionFailures(copy, 'repository').join('\n'), /PAL/);
    }
});

test('default SDK isolation never grants permission to distribute Spark or Git history', () => {
    assert.deepEqual(distributionFailures(decisions, 'default'), []);
    const pending = { ...decisions, [SPARK]: { disposition: 'pending' } };
    assert.deepEqual(distributionFailures(pending, 'default'), []);
    assert.equal(distributionFailures(pending, 'spark').length, 1);
    assert.throws(() => distributionFailures(decisions, 'unknown'), /Unknown license scope/);
});

test('owner risk acceptance does not waive missing Spark authorization', () => {
    const copy = JSON.parse(JSON.stringify(decisions));
    copy[SPARK] = {
        disposition: 'owner-risk-accepted',
        decidedBy: 'owner',
        recorded: '2027-01-02',
        riskAccepted: true,
    };
    assert.equal(distributionFailures(copy, 'spark').length, 1);
    copy[SPARK].disposition = 'accepted';
    assert.equal(distributionFailures(copy, 'spark').length, 1);
});
