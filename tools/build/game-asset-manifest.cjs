#!/usr/bin/env node
'use strict';
// Deterministic loose-file build manifest. Package files are metadata partitions, not archive payloads.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const Module = require('node:module');
const ts = require('typescript');
const source = path.resolve(__dirname, '../../src/air/assets/game-manifest.ts');
const mod = new Module(source, module);
mod._compile(
    ts.transpileModule(fs.readFileSync(source, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText,
    source,
);
const { createAirGameManifest } = mod.exports;
const hex = (data) => createHash('sha256').update(data).digest('hex');
const json = (data) => JSON.stringify(data, null, 2) + '\n';

function inside(root, file) {
    const relative = path.relative(root, file);
    return relative && !relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative);
}

async function buildManifest(config, assetRoot) {
    const root = fs.realpathSync(assetRoot);
    const skeleton = createAirGameManifest({
        version: config.version,
        assets: config.assets.map((entry) => ({ ...entry, bytes: 0, sha256: '0'.repeat(64) })),
    });
    const assets = [];
    for (const item of skeleton.data.assets) {
        const file = fs.realpathSync(path.resolve(root, item.path));
        if (!inside(root, file) || !fs.statSync(file).isFile())
            throw new Error('asset outside root/not a file: ' + item.id);
        const hasher = createHash('sha256');
        let bytes = 0;
        for await (const chunk of fs.createReadStream(file)) {
            bytes += chunk.length;
            hasher.update(chunk);
        }
        assets.push({ ...item, bytes, sha256: hasher.digest('hex') });
    }
    return createAirGameManifest({ version: 1, assets }).data;
}

function packageFiles(manifest) {
    const result = new Map();
    for (const name of [...new Set(manifest.assets.map((a) => a.pack))].sort()) {
        const assets = manifest.assets.filter((a) => a.pack === name);
        result.set('pack-' + name + '.json', json({ version: 1, assets }));
    }
    const packages = [...result].map(([file, text]) => ({
        file,
        manifestSha256: hex(text),
        manifestBytes: Buffer.byteLength(text),
        // Sum of declared uncompressed loose file sizes, not a network/Steam measurement.
        payloadBytes: JSON.parse(text).assets.reduce((sum, asset) => sum + asset.bytes, 0),
    }));
    result.set('packages.json', json({ version: 1, packages }));
    result.set('manifest.json', json(manifest));
    return result;
}

function writeChanged(output, files) {
    fs.mkdirSync(output, { recursive: true });
    const changed = [];
    for (const [name, text] of files) {
        const file = path.join(output, name);
        if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) continue;
        const tmp = file + '.tmp-' + process.pid;
        fs.writeFileSync(tmp, text, { flag: 'wx' });
        try {
            fs.renameSync(tmp, file);
        } finally {
            if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
        }
        changed.push(name);
    }
    return changed;
}

async function main([configFile, assetRoot, output]) {
    if (!configFile || !assetRoot || !output)
        throw new Error('usage: node tools/build/game-asset-manifest.cjs config.json assetRoot outputDir');
    const manifest = await buildManifest(JSON.parse(fs.readFileSync(configFile, 'utf8')), assetRoot);
    const files = packageFiles(manifest);
    console.log(JSON.stringify({ assets: manifest.assets.length, changed: writeChanged(output, files) }));
}
if (require.main === module)
    main(process.argv.slice(2)).catch((e) => {
        console.error(e.message);
        process.exitCode = 1;
    });
module.exports = { buildManifest, packageFiles, writeChanged, createAirGameManifest };
