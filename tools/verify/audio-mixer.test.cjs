const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const Module = require('node:module');
const filename = path.resolve(__dirname, '../../src/air/audio/audio-mixer.ts');
const src = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
});
const moduleUnderTest = new Module(filename, module);
moduleUnderTest._compile(src.outputText, filename);
const { AudioMixer, AIR_AUDIO_BUSES } = moduleUnderTest.exports;
test('six independent buses multiply master and mute only selected channel', () => {
    const mixer = new AudioMixer();
    assert.deepEqual(AIR_AUDIO_BUSES, ['master', 'music', 'sfx', 'voice', 'ui', 'ambient']);
    mixer.setVolume('master', 0.5);
    mixer.setVolume('music', 0.4);
    mixer.setVolume('voice', 0.3);
    assert.equal(mixer.gain('music'), 0.2);
    assert.equal(mixer.gain('voice'), 0.15);
    assert.equal(mixer.gain('sfx'), 0.5);
    mixer.setMuted('music', true);
    assert.equal(mixer.gain('music'), 0);
    assert.equal(mixer.gain('ambient'), 0.5);
    mixer.setMuted('master', true);
    assert.equal(mixer.gain('voice'), 0);
    mixer.setMuted('master', false);
    assert.equal(mixer.gain('voice'), 0.15);
});
test('explicit-time fades reach the target independent of frame partition and can be superseded', () => {
    for (const parts of [[0.25, 0.75], [0.1, 0.2, 0.7], [1]]) {
        const m = new AudioMixer();
        m.fade('music', 0.2, 1);
        for (const dt of parts) m.advance(dt);
        assert.ok(Math.abs(m.get('music').volume - 0.2) < 1e-12);
        m.advance(1);
        assert.equal(m.get('music').volume, 0.2);
    }
    const m = new AudioMixer();
    let notices = 0;
    const off = m.onChange(() => notices++);
    m.fade('sfx', 0, 1);
    m.advance(0.5);
    assert.equal(m.get('sfx').volume, 0.5);
    m.setVolume('sfx', 0.7);
    m.advance(1);
    assert.equal(m.get('sfx').volume, 0.7);
    assert.equal(notices, 2);
    off();
    m.setVolume('sfx', 0.8);
    assert.equal(notices, 2);
});
test('versioned storage round-trip, missing value and corrupt restore leave live policy intact', () => {
    const data = new Map();
    const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
    const m = new AudioMixer();
    m.setVolume('ui', 0.2);
    m.setMuted('ambient', true);
    m.save(storage, 'volume');
    const n = new AudioMixer();
    assert.equal(n.load(storage, 'missing'), false);
    assert.equal(n.load(storage, 'volume'), true);
    assert.deepEqual(n.snapshot(), m.snapshot());
    const bad = JSON.parse(data.get('volume'));
    bad.buses.ambient.volume = NaN;
    assert.throws(() => n.restore(bad), /volume/);
    assert.deepEqual(n.snapshot(), m.snapshot());
    assert.throws(() => n.restore({ ...bad, version: 2 }), /unsupported/);
    assert.throws(() => n.setVolume('voice', 1.1), /volume/);
    assert.throws(() => n.advance(-1), /delta/);
    assert.deepEqual(n.snapshot(), m.snapshot());
});
