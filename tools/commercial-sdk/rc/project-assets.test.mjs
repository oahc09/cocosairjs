import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { projectFiles } from '../cli/project-assets.mjs';
function setup(t, entries) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'air-project-assets-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    for (const name of ['index.html', 'game.mjs', 'rules.mjs']) fs.writeFileSync(path.join(dir, name), name);
    fs.mkdirSync(path.join(dir, 'assets'));
    for (const name of ['one.json', 'two.mjs', 'theme.css']) fs.writeFileSync(path.join(dir, 'assets', name), name);
    if (entries)
        fs.writeFileSync(
            path.join(dir, 'air-assets.json'),
            JSON.stringify({ schema: 'air-project-assets-v1', assets: entries }),
        );
    return dir;
}
const item = (id, dependencies = []) => ({ id: 'assets/' + id, dependencies });
test('legacy projects without explicit declaration retain original three entries', (t) => {
    const d = setup(t);
    assert.deepEqual([...projectFiles(d).keys()], ['index.html', 'game.mjs', 'rules.mjs']);
});
test('declared assets loaded in stable order, original bytes, no unrelated project files', (t) => {
    const d = setup(t, [item('two.mjs', ['assets/one.json']), item('one.json')]);
    const r = projectFiles(d);
    assert.deepEqual([...r.keys()], ['index.html', 'game.mjs', 'rules.mjs', 'assets/one.json', 'assets/two.mjs']);
    assert.equal(r.get('assets/two.mjs').toString(), 'two.mjs');
});
test('missing declared files fail early', (t) => {
    assert.throws(() => projectFiles(setup(t, [item('not-present.json')])), /ENOENT/);
});
test('dependency names must be declared', (t) => {
    assert.throws(() => projectFiles(setup(t, [item('two.mjs', ['assets/one.json'])])), /Missing declared dependency/);
});
test('explicit cyclic dependency declarations rejected', (t) => {
    assert.throws(
        () => projectFiles(setup(t, [item('two.mjs', ['assets/one.json']), item('one.json', ['assets/two.mjs'])])),
        /Cyclic/,
    );
});
test('duplicate asset names rejected', (t) => {
    assert.throws(() => projectFiles(setup(t, [item('one.json'), item('one.json')])), /duplicate/);
});
test('unknown asset format has no verified mount contract', (t) => {
    assert.throws(() => projectFiles(setup(t, [item('other.tiff')])), /Invalid/);
});
