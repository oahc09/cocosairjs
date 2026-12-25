// Specialized example probes use the same compiler-source receipt as current SDK builds.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { verifySourceBinding } = require('../build/source-binding.cjs');

function verifyExampleProbeSources(root, bundle, files) {
    const binding = verifySourceBinding(root, bundle);
    assert.ok(binding.matches, 'candidate bundle/map/current source binding is required');
    const receipt = JSON.parse(fs.readFileSync(bundle + '.sources.json'));
    const compilerPaths = new Set(receipt.sources.map((entry) => entry.path));
    const required = files.map((file) => {
        const logical = path.relative(root, path.resolve(root, file)).split(path.sep).join('/');
        return { file: logical, matches: compilerPaths.has(logical) };
    });
    assert.ok(
        required.every((row) => row.matches),
        'required implementation must be present: ' +
            required
                .filter((r) => !r.matches)
                .map((r) => r.file)
                .join(', '),
    );
    return { binding, required };
}

module.exports = { verifyExampleProbeSources };
