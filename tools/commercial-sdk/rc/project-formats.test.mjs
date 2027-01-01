import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as cli from '../cli/host/local-resource-contract.mjs';
import * as game from '../game-host/local-resource-contract.mjs';
import * as fixture from '../local-resource-contract.mjs';
test('same concrete asset MIME contracts by project, desktop and local fixture hosts', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'air-formats-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    for (const [ext, type] of [
        ['.atlas', 'text/plain;charset=utf-8'],
        ['.fnt', 'text/plain;charset=utf-8'],
        ['.gltf', 'model/gltf+json'],
        ['.ktx2', 'image/ktx2'],
    ]) {
        const id = 'sample' + ext,
            b = Buffer.from('test bytes');
        fs.writeFileSync(path.join(root, id), b);
        assert(cli.supportedAssetId(id));
        for (const host of [cli, game, fixture]) {
            const m = host.mountAssets(root, [{ id, size: b.length, sha256: host.digest(b) }]);
            assert.equal(m.get('/' + id).type, type);
            assert.deepEqual(m.get('/' + id).bytes, b);
        }
    }
    assert.equal(cli.supportedAssetId('sample.tiff'), false);
});
