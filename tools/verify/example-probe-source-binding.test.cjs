const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSourceBinding } = require('../build/source-binding.cjs');
const { externalizeSources } = require('../build/source-map-publication.cjs');
const { verifyExampleProbeSources } = require('./example-probe-source-binding.cjs');

test('specialized probes admit externalized map and exact required source paths, reject missing or changed ones', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'air-specialized-source-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.mkdirSync(path.join(root, 'src'));
    fs.mkdirSync(path.join(root, 'build'));
    const file = path.join(root, 'src', 'entry.ts'),
        bundle = path.join(root, 'build', 'runtime.js');
    const source = 'export const value=1;\n';
    fs.writeFileSync(file, source);
    fs.writeFileSync(path.join(root, 'src', 'omitted.ts'), source);
    fs.writeFileSync(bundle, 'const value=1;\n');
    const map = {
        version: 3,
        file: 'runtime.js',
        sources: ['../src/entry.ts'],
        sourcesContent: [source],
        names: [],
        mappings: 'AAAA',
    };
    fs.writeFileSync(bundle + '.map', JSON.stringify(externalizeSources(map)));
    fs.writeFileSync(bundle + '.sources.json', JSON.stringify(createSourceBinding(root, bundle, map)));
    assert.equal(JSON.parse(fs.readFileSync(bundle + '.map')).sourcesContent, undefined);
    const result = verifyExampleProbeSources(root, bundle, [file]);
    assert.equal(result.binding.compared, 1);
    assert.deepEqual(result.required, [{ file: 'src/entry.ts', matches: true }]);
    assert.throws(
        () => verifyExampleProbeSources(root, bundle, ['src/omitted.ts']),
        /required implementation must be present: src\/omitted.ts/,
    );
    fs.writeFileSync(file, source + '// changed\n');
    assert.throws(
        () => verifyExampleProbeSources(root, bundle, [file]),
        /candidate bundle\/map\/current source binding is required/,
    );
});
