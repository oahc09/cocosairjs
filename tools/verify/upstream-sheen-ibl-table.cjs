/* Reproduce table entries and validate interpolation against independent quadrature. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { energy } = require('../../test/fixtures/u11-sheen-furnace/oracle.cjs');

const source = fs.readFileSync(path.resolve(__dirname, '../../src/air/assets/gltf/material/sheen-ibl.ts'), 'utf8');
const literal = source.match(/AIR_SHEEN_ENERGY_GRID = (\[[\s\S]*?\]) as const;/)[1];
const table = JSON.parse(literal.replace(/,\s*\]/, ']'));
assert.equal(table.length, 361);
assert(table.every((v) => Number.isFinite(v) && v >= 0 && v <= 1));
const grid = (i) => 0.1 + 0.9 * i / 18;
function lookup(nv, rough) {
    const coord = (v) => (Math.max(0.1, Math.min(1, v)) - 0.1) * 20;
    const x = coord(rough);
    const y = coord(nv);
    const i = Math.min(17, Math.floor(y));
    const j = Math.min(17, Math.floor(x));
    const a = x - j;
    const b = y - i;
    const k = i * 19 + j;
    return (table[k] * (1 - a) + table[k + 1] * a) * (1 - b)
        + (table[k + 19] * (1 - a) + table[k + 20] * a) * b;
}

const lattice = [];
for (const i of [0, 2, 7, 12, 18]) {
    for (const j of [0, 4, 10, 18]) {
        const ref = energy(grid(j), grid(i), 65536);
        const actual = table[i * 19 + j];
        const abs = Math.abs(ref - actual);
        lattice.push({ i, j, ref, actual, abs });
        assert(abs < 1e-7);
    }
}
const heldOut = [];
for (let k = 0; k < 49; k++) {
    const nv = 0.1 + 0.9 * ((k * 29) % 49 + 0.5) / 49;
    const rough = 0.1 + 0.9 * ((k * 17) % 49 + 0.5) / 49;
    const ref = energy(rough, nv, 262144);
    const actual = lookup(nv, rough);
    const abs = Math.abs(ref - actual);
    heldOut.push({ nv, rough, ref, actual, abs });
    assert(abs < 0.01);
}
const boundary = [[-0.2, 0.5], [0.6, 0], [2, 0.3], [0.8, 2], [0, 0], [2, 2]]
    .map(([nv, rough]) => {
        const actual = lookup(nv, rough);
        const expected = lookup(Math.max(0.1, Math.min(1, nv)), Math.max(0.1, Math.min(1, rough)));
        assert.equal(actual, expected);
        return { nv, rough, actual, expected };
    });
const result = {
    scope: 'CPU numerical directional-energy interpolation validation, not a GPU render or exact grazing certification',
    sourceSHA256: crypto.createHash('sha256').update(source).digest('hex'),
    latticeSamples: 65536,
    independentSamples: 262144,
    lattice,
    heldOut,
    boundary,
    maxLatticeError: Math.max(...lattice.map((v) => v.abs)),
    maxHeldOutError: Math.max(...heldOut.map((v) => v.abs)),
};
if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ passed: true, lattice: lattice.length, heldOut: heldOut.length, boundary: boundary.length,
    maxLatticeError: result.maxLatticeError, maxHeldOutError: result.maxHeldOutError }));
