const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHash, webcrypto } = require('node:crypto');
const {
    mkdtempSync,
    mkdirSync,
    copyFileSync,
    readFileSync,
    writeFileSync,
    statSync,
    symlinkSync,
    rmSync,
} = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
    buildManifest,
    packageFiles,
    writeChanged,
    createAirGameManifest,
} = require('../build/game-asset-manifest.cjs');
globalThis.crypto ??= webcrypto;
const h = (bytes) => createHash('sha256').update(bytes).digest('hex');
const desc = (id, deps = [], pack = 'common', name = id + '.bin') => ({
    id,
    path: name,
    pack,
    dependencies: deps,
    license: 'test-fixture-declaration',
});
const asset = (id, deps = [], pack = 'common', name = id + '.bin', data = Buffer.from(id)) => ({
    ...desc(id, deps, pack, name),
    bytes: data.length,
    sha256: h(data),
});
const catalog = (assets) => createAirGameManifest({ version: 1, assets });
const graph = () => [asset('z', ['b', 'a'], 'scene'), asset('b', ['a']), asset('a')];

test('canonical stable records and dependency closure, deduplication, snapshot', () => {
    const a = graph(),
        first = catalog(a),
        second = catalog(a.slice().reverse());
    assert.deepEqual(first.data, second.data);
    assert.deepEqual(
        first.order(['z', 'b']).map((x) => x.id),
        ['a', 'b', 'z'],
    );
    a[0].dependencies.length = 0;
    assert.deepEqual(
        first.order(['z']).map((x) => x.id),
        ['a', 'b', 'z'],
    );
    assert.ok(Object.isFrozen(first.get('z').dependencies));
    assert.match(first.cacheKey('z'), /^sha256:[a-f0-9]{64}$/);
});
test('missing dependencies, cycles (even unreachable), duplicates and invalid paths rejected', () => {
    for (const entries of [
        [asset('a', ['gone'])],
        [asset('a', ['a'])],
        [asset('a', ['b']), asset('b', ['a'])],
        [asset('good'), asset('a', ['b']), asset('b', ['a'])],
        [asset('a'), asset('a')],
        [asset('a', [], 'common', 'A.png'), asset('b', [], 'common', 'a.png')],
        [asset('a', ['b', 'b']), asset('b')],
        ...[
            '../bad',
            '/absolute',
            'https://cdn.test/file',
            'a\\b',
            'a/%2e%2e/x',
            'a/NUL.txt',
            'a/..',
            'a/trailing.',
        ].map((p) => [asset('a', [], 'common', p)]),
        [{ ...asset('a'), sha256: 'not-a-hash' }],
        [{ ...asset('a'), license: ' ' }],
    ])
        assert.throws(() => catalog(entries), { code: 'AIR_E_MANIFEST' });
    assert.throws(() => catalog(graph()).get('nope'), { code: 'AIR_E_MANIFEST' });
});
test('exact view bytes, caller mutation, corruption and truncation are detected', async () => {
    const bytes = Buffer.from([88, 0, 1, 2, 99]);
    const view = bytes.subarray(1, 4);
    const m = catalog([asset('a', [], 'common', 'a.bin', view)]);
    const pending = m.verify('a', view);
    view[1] = 123;
    const verified = await pending;
    assert.deepEqual([...verified], [0, 1, 2]);
    assert.equal(verified.buffer.byteLength, 3);
    await assert.rejects(m.verify('a', view), /SHA-256 mismatch/);
    await assert.rejects(m.verify('a', view.subarray(0, 2)), /byte length mismatch/);
});
test('deep dependency chain uses iterative traversal', () => {
    const a = Array.from({ length: 12000 }, (_, i) => asset('a' + i, i ? ['a' + (i - 1)] : []));
    assert.equal(catalog(a).order(['a11999']).length, 12000);
});
function temporary(t) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'air-manifest-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    return root;
}
test('actual bitmap font files and JSON: deterministic two roots, changed pack only, integrity', async (t) => {
    const base = temporary(t),
        roots = ['one', 'two'].map((x) => path.join(base, x)),
        out = path.join(base, 'out');
    const project = path.resolve(__dirname, '../..');
    for (const root of roots) {
        mkdirSync(path.join(root, 'fonts'), { recursive: true });
        mkdirSync(path.join(root, 'level'));
        copyFileSync(path.join(project, 'test/fixtures/bmfont/font.fnt'), path.join(root, 'fonts/font.fnt'));
        copyFileSync(path.join(project, 'test/fixtures/bmfont/page.png'), path.join(root, 'fonts/page.png'));
        writeFileSync(path.join(root, 'level/settings.json'), '{"difficulty":1}\n');
    }
    const config = {
        version: 1,
        assets: [
            desc('levels', ['font'], 'level', 'level/settings.json'),
            desc('font', ['page'], 'fonts', 'fonts/font.fnt'),
            desc('page', [], 'fonts', 'fonts/page.png'),
        ],
    };
    const one = await buildManifest(config, roots[0]),
        two = await buildManifest({ version: 1, assets: config.assets.slice().reverse() }, roots[1]);
    assert.deepEqual(one, two);
    const packs = packageFiles(one);
    assert.deepEqual([...packs], [...packageFiles(two)]);
    const changed = writeChanged(out, packs);
    assert.equal(changed.length, 4);
    const fontFile = path.join(out, 'pack-fonts.json'),
        before = readFileSync(fontFile),
        mtime = statSync(fontFile).mtimeMs;
    assert.deepEqual(writeChanged(out, packs), []);
    const manifest = catalog(one.assets);
    for (const item of manifest.order(['levels'])) {
        const actual = readFileSync(path.join(roots[0], item.path));
        assert.deepEqual(Buffer.from(await manifest.verify(item.id, actual)), actual);
    }
    const index = JSON.parse(packs.get('packages.json'));
    for (const info of index.packages) assert.equal(info.manifestSha256, h(packs.get(info.file)));
    writeFileSync(path.join(roots[0], 'level/settings.json'), '{"difficulty":2}\n');
    const updated = await buildManifest(config, roots[0]),
        newPacks = packageFiles(updated);
    assert.deepEqual(writeChanged(out, newPacks), ['pack-level.json', 'packages.json', 'manifest.json']);
    assert.deepEqual(readFileSync(fontFile), before);
    assert.equal(statSync(fontFile).mtimeMs, mtime);
    const updatedCatalog = catalog(updated.assets);
    assert.equal(updatedCatalog.cacheKey('font'), manifest.cacheKey('font'));
    assert.notEqual(updatedCatalog.cacheKey('levels'), manifest.cacheKey('levels'));
    assert.equal(updatedCatalog.get('levels').bytes, 17);
    await assert.rejects(
        manifest.verify('levels', readFileSync(path.join(roots[0], 'level/settings.json'))),
        /SHA-256 mismatch/,
    );
});
test('missing local file and symlink outside asset root fail before output', async (t) => {
    const base = temporary(t),
        root = path.join(base, 'assets');
    mkdirSync(root);
    const config = { version: 1, assets: [desc('a')] };
    await assert.rejects(buildManifest(config, root), /ENOENT/);
    if (process.platform === 'win32') {
        // Junctions exercise the same realpath boundary without file symlink privileges.
        const outside = path.join(base, 'outside');
        mkdirSync(outside);
        writeFileSync(path.join(outside, 'a.bin'), 'x');
        symlinkSync(outside, path.join(root, 'redirect'), 'junction');
        config.assets[0].path = 'redirect/a.bin';
    } else {
        writeFileSync(path.join(base, 'outside.bin'), 'x');
        symlinkSync(path.join(base, 'outside.bin'), path.join(root, 'a.bin'));
    }
    await assert.rejects(buildManifest(config, root), /outside root/);
});
