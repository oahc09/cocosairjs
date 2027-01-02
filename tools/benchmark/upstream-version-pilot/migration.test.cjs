const { test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { inventory, legacy } = require('./migration.cjs');
test('only literal module references, including re-exports and dynamic imports, are reported', () => {
    const source = [
        "import { SSRPass } from 'three/addons/postprocessing/SSRPass.js';",
        "export { Water } from 'three/examples/jsm/objects/Water2.js';",
        "const refractor = () => import('three/addons/objects/Refractor.js');",
        "const similar = 'three/addons/postprocessing/SSRPass.js';",
        "// import 'three/addons/shaders/GammaCorrectionShader.js';",
        "import 'unrelated/addons/postprocessing/SSRPass.js';",
        "import { WebGLRenderer } from 'three';",
    ].join('\n');
    for (const r of [187, 188]) {
        const rows = inventory(source, 'fixture.ts', r);
        assert.deepEqual(
            rows.map((x) => x.line),
            [1, 2, 3],
        );
        assert.ok(rows.every((x) => x.status === (r === 188 ? 'REMOVED_IN_R188' : 'AVAILABLE_IN_R187')));
    }
});
test('each diagnosis matches the actual two isolated official package trees', () => {
    for (const r of [187, 188]) {
        const pkgRoot = path.join(__dirname, 'r' + r, 'node_modules/three');
        assert.equal(require(path.join(pkgRoot, 'package.json')).version, '0.' + r + '.0');
        for (const name of legacy.keys())
            assert.equal(existsSync(path.join(pkgRoot, 'examples/jsm', name)), r === 187, name);
    }
});
