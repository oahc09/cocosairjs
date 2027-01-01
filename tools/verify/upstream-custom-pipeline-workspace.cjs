// Use the actual Gallery staging closure, not the repository root. The SDK
// remains the explicitly supplied, independently source-bound runtime mount.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { prepareExampleWorkspace } = require('./example-workspace.cjs');
const relative = 'examples/shared/custom-pipeline';
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
function prepareCustomPipelineWorkspace(root, id) {
    const stage = prepareExampleWorkspace(root, id, fs.mkdtempSync(path.join(os.tmpdir(), 'air-custom-gallery-')));
    const manifest = JSON.parse(fs.readFileSync(path.join(root, relative, 'manifest.json'), 'utf8'));
    const vendorManifest = fs.readFileSync(path.join(root, manifest.originManifest));
    assert.equal(sha(vendorManifest), manifest.originManifestSha256);
    const vendor = JSON.parse(vendorManifest);
    assert.equal(vendor.revision, manifest.upstreamPinnedRevision);
    for (const [name, entry] of Object.entries(manifest.assets)) {
        const original = fs.readFileSync(path.join(root, entry.origin));
        const staged = fs.readFileSync(path.join(stage.serveRoot, relative, name));
        assert(original.equals(staged), 'staged Custom pipeline bytes differ from pinned vendor asset: ' + name);
        assert.equal(staged.length, entry.bytes);
        assert.equal(sha(staged), entry.sha256);
        assert.equal(entry.sha256, vendor.outputs[entry.origin]);
    }
    assert.equal(sha(fs.readFileSync(path.join(stage.serveRoot, relative, 'LICENSE'))), manifest.license.sha256);
    // Do not serve vendor directly as a fallback.
    assert(!fs.existsSync(path.join(stage.serveRoot, 'vendor')));
    return {
        serveRoot: stage.serveRoot,
        receipt: {
            method: 'prepareExampleWorkspace / exact copied Gallery bytes',
            stagedInputs: stage.inputs.length,
            referenceCount: stage.references.length,
            sharedAssets: manifest.assets,
            vendorUnavailable: true,
        },
    };
}
module.exports = { prepareCustomPipelineWorkspace, relative };
