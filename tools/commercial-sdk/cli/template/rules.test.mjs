import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initial, move, valid } from './rules.mjs';
test('collect, backtrack, win and restart', () => {
    const a = move(initial(), 1);
    assert.deepEqual(a, { version: 1, position: 1, score: 1 });
    assert.equal(move(a, -1).score, 1);
    const won = move(move(a, 1), 1);
    assert.equal(won.score, 3);
    assert.equal(move(won, -1), won);
    assert.equal(initial().score, 0);
});
test('invalid states and inputs fail', () => {
    assert.equal(valid({ version: 1, position: 4, score: 4 }), false);
    assert.throws(() => move(initial(), 9));
    assert.throws(() => move(null, 1));
});
