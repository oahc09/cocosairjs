const fs = require('node:fs'),
    crypto = require('node:crypto'),
    path = require('node:path'),
    assert = require('node:assert/strict'),
    { performance } = require('node:perf_hooks');
const { transformSync } = require('esbuild');
const source = path.resolve('src/air/rendering/marching-cubes.ts');
const { code } = transformSync(fs.readFileSync(source, 'utf8'), { loader: 'ts', format: 'cjs', target: 'node22' });
const temp = { exports: {} };
new Function('module', 'exports', 'require', code)(temp, temp.exports, require);
const { AirMarchingCubes } = temp.exports;
const quantile = (a, q) => a.slice().sort((a, b) => a - b)[Math.ceil(a.length * q) - 1];
const sha = (a) =>
    crypto
        .createHash('sha256')
        .update(Buffer.from(a.buffer, a.byteOffset, a.byteLength))
        .digest('hex');
function metrics(m) {
    return {
        activeCells: m.activeCells,
        visitedCells: m.visitedCells,
        vertices: m.vertices,
        triangles: m.triangles,
        scratchBytes: m.scratchBytes,
        normalEvaluations: m.normalEvaluations,
        positionHash: sha(m.positions),
        indexHash: sha(m.indices),
    };
}
function compare(a, b) {
    assert.equal(a.triangles, b.triangles);
    assert.equal(a.activeCells, b.activeCells);
    for (let i = 0; i < a.indices.length; i++)
        for (let c = 0; c < 3; c++) {
            assert.equal(a.positions[a.indices[i] * 3 + c], b.positions[b.indices[i] * 3 + c]);
            assert.equal(a.normals[a.indices[i] * 3 + c], b.normals[b.indices[i] * 3 + c]);
        }
}
(async () => {
    const { field } = await import('../../test/fixtures/marching-cubes-native/metaballs.mjs');
    const rows = [];
    for (const n of [28, 64, 100]) {
        const indexed = new AirMarchingCubes({ resolution: n }),
            reference = new AirMarchingCubes({ resolution: n, mode: 'reference' });
        const fields = [field(n, 0), field(n, 0.12), field(n, 0.24)];
        for (const f of fields) compare(indexed.extract(f, 0), reference.extract(f, 0));
        for (let i = 0; i < 6; i++) {
            indexed.extract(fields[i % 3], 0);
            reference.extract(fields[i % 3], 0);
        }
        const times = { indexed: [], reference: [] };
        for (let i = 0; i < 16; i++)
            for (const [name, impl] of i % 2
                ? [
                      ['reference', reference],
                      ['indexed', indexed],
                  ]
                : [
                      ['indexed', indexed],
                      ['reference', reference],
                  ]) {
                const start = performance.now();
                impl.extract(fields[i % 3], 0);
                times[name].push(performance.now() - start);
            }
        const a = indexed.extract(fields[0], 0),
            b = reference.extract(fields[0], 0);
        compare(a, b);
        const p95i = quantile(times.indexed, 0.95),
            p95r = quantile(times.reference, 0.95);
        rows.push({
            n,
            workload:
                'fixed authored ten metaballs + bounded ground; field generation excluded; exact expanded position/normal parity',
            metrics: { indexed: metrics(a), reference: metrics(b) },
            times,
            p50: { indexed: quantile(times.indexed, 0.5), reference: quantile(times.reference, 0.5) },
            p95: { indexed: p95i, reference: p95r },
            p95Reduction: 1 - p95i / p95r,
            targetMet: n === 28 ? null : 1 - p95i / p95r >= 0.25,
        });
    }
    console.log(
        JSON.stringify(
            {
                completed: true,
                platform: process.platform,
                node: process.version,
                sourceSha256: sha(fs.readFileSync(source)),
                scope: 'CPU extraction only; new dense triangle-soup reference is not historical CocosAirJS baseline; no GPU/performance claim',
                rows,
            },
            null,
            2,
        ),
    );
})().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
