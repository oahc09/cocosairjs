const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
// Load the actual TypeScript reducer and adapter; only the engine-free type imports are erased.
const root = path.resolve(__dirname, '../..');
const compiled = new Map();
function load(file) {
    if (compiled.has(file)) return compiled.get(file);
    const filename = path.join(root, 'src/air/input', file + '.ts');
    const result = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    });
    const m = new Module(filename, module);
    m.require = (name) => (name === './action-state' ? load('action-state') : require(name));
    m._compile(result.outputText, filename);
    compiled.set(file, m.exports);
    return m.exports;
}
const { createActionState, replaceActionInputBindings } = load('action-state');
const { createGamepadActionInput } = load('gamepad-action-input');
const pad = (slot, a = 0, x = 0, actuator) => ({
    index: slot,
    connected: true,
    mapping: 'standard',
    buttons: [{ value: a }, { value: 0 }],
    axes: [x],
    vibrationActuator: actuator,
});
const jump = { action: 'jump', control: 'button', index: 0 };
const move = { action: 'move', control: 'axis', index: 0, deadZone: 0.2 };
const confirm = { action: 'confirm', control: 'button', index: 0 };
function host() {
    let pads = [];
    let active = true;
    const state = createActionState({ actions: { jump: {}, confirm: {}, move: { mode: 'axis' } } });
    const input = createGamepadActionInput({
        state,
        contexts: { game: [jump, move], menu: [confirm] },
        context: 'game',
        getGamepads: () => pads,
        active: () => active,
    });
    return {
        state,
        input,
        sample(list) {
            pads = list;
            input.sample();
        },
        active(v) {
            active = v;
        },
    };
}
test('held-on-connect is ignored; neutral arms and movement is scaled after dead zone', () => {
    const h = host();
    h.sample([pad(0, 1, 0.6)]);
    assert.equal(h.state.held('jump'), false);
    assert.equal(h.state.axis('move'), 0);
    h.sample([pad(0, 0, 0.2)]);
    h.sample([pad(0, 1, 0.6)]);
    assert.equal(h.state.held('jump'), true);
    assert.ok(Math.abs(h.state.axis('move') - 0.5) < 1e-12);
    assert.deepEqual(h.state.consumeTick().pressed, ['jump']);
    h.sample([pad(0, 1, -0.6)]);
    assert.deepEqual(h.state.consumeTick().pressed, []);
    assert.ok(Math.abs(h.state.axis('move') + 0.5) < 1e-12);
    h.sample([pad(0)]);
    assert.deepEqual(h.state.consumeTick().released, ['jump']);
    h.input.dispose();
});
test('context switching discards only device contributions and needs a new deliberate press', () => {
    const h = host();
    const keyboard = { backend: 'dom', physicalCode: 'Space' };
    h.state.press('jump', keyboard);
    h.sample([pad(0)]);
    h.sample([pad(0, 1)]);
    h.input.setContext('menu');
    assert.equal(h.state.held('jump'), true);
    assert.deepEqual(h.state.heldSources('jump'), [keyboard]);
    h.sample([pad(0, 1)]);
    assert.equal(h.state.held('confirm'), false);
    h.sample([pad(0)]);
    h.sample([pad(0, 1)]);
    assert.equal(h.state.held('confirm'), true);
    h.input.dispose();
    assert.equal(h.state.held('confirm'), false);
    assert.equal(h.state.held('jump'), true);
});
test('conflicting rebind is rejected atomically; another context binding is independent', () => {
    const h = host();
    h.sample([pad(0)]);
    h.sample([pad(0, 1, 0.6)]);
    assert.throws(() => h.input.rebind('game', 'confirm', [confirm]), /conflicting/);
    assert.equal(h.state.held('jump'), true);
    h.input.rebind('game', 'jump', [{ ...jump, index: 1 }]);
    assert.equal(h.state.held('jump'), false);
    const p = pad(0);
    p.buttons[1].value = 1;
    h.sample([p]);
    assert.equal(h.state.held('jump'), false);
    p.buttons[1].value = 0;
    h.sample([p]);
    p.buttons[1].value = 1;
    h.sample([p]);
    assert.equal(h.state.held('jump'), true);
    h.input.dispose();
});
test('disconnect clears stale edges without clearing another slot, focus and gate re-arm', () => {
    const h = host();
    h.sample([pad(0), pad(1)]);
    h.sample([pad(0, 1), pad(1, 1)]);
    assert.equal(h.state.heldSources('jump').length, 2);
    h.sample([null, pad(1, 1)]);
    assert.equal(h.state.heldSources('jump').length, 1);
    assert.equal(h.state.consumeTick().transitions.length, 1);
    h.sample([pad(0, 1), pad(1, 1)]);
    assert.equal(h.state.heldSources('jump').length, 1);
    h.input.suspend();
    h.sample([pad(0, 1), pad(1, 1)]);
    assert.equal(h.state.held('jump'), false);
    h.input.resume();
    h.sample([pad(0, 1), pad(1, 1)]);
    assert.equal(h.state.held('jump'), false);
    h.sample([pad(0), pad(1)]);
    h.sample([pad(0, 1), pad(1, 1)]);
    assert.equal(h.state.heldSources('jump').length, 2);
    h.active(false);
    h.sample([pad(0, 1), pad(1, 1)]);
    h.active(true);
    h.sample([pad(0, 1), pad(1, 1)]);
    assert.equal(h.state.held('jump'), false);
    h.input.dispose();
    assert.throws(() => h.input.sample(), /disposed/);
});
test('capability detection never invokes haptics; unknown layouts ignored', () => {
    const h = host();
    let calls = 0;
    const actuator = {
        effects: ['dual-rumble'],
        playEffect: () => {
            calls++;
        },
    };
    h.sample([pad(0, 0, 0, actuator)]);
    assert.equal(h.input.supportsDualRumble(0), true);
    assert.equal(h.input.supportsDualRumble(1), false);
    h.sample([{ ...pad(0, 1, 1, actuator), mapping: '' }]);
    assert.equal(h.input.supportsDualRumble(0), false);
    assert.equal(h.state.held('jump'), false);
    assert.equal(calls, 0);
    h.input.dispose();
});
test('native and DOM rebinding is atomic, old routed presses forgotten and manual input survives', () => {
    const key = (code) => ({ backend: 'dom', physicalCode: code });
    const hud = { backend: 'manual', pointerId: 7 };
    const state = createActionState({
        actions: {
            jump: { sources: [key('Space'), hud] },
            confirm: {},
            move: { mode: 'axis', sources: [{ source: key('ArrowLeft'), value: -1 }] },
        },
    });
    state.press('jump', key('Space'));
    state.press('jump', hud);
    state.press('move', key('ArrowLeft'));
    assert.throws(
        () => replaceActionInputBindings(state, { jump: [key('KeyF')], confirm: [key('KeyF')] }),
        /conflicting/,
    );
    assert.equal(state.axis('move'), -1);
    assert.deepEqual(state.actionsFor(key('Space')), ['jump']);
    replaceActionInputBindings(state, { confirm: [key('Space')], move: [{ source: key('KeyD'), value: 1 }] });
    assert.deepEqual(state.heldSources('jump'), [hud]);
    assert.equal(state.axis('move'), 0);
    assert.deepEqual(state.actionsFor(key('Space')), ['confirm']);
    assert.deepEqual(state.actionsFor(key('ArrowLeft')), []);
    assert.deepEqual(state.actionsFor(hud), ['jump']);
    assert.deepEqual(
        state.consumeTick().transitions.map((t) => t.source),
        [hud],
    );
    state.release('confirm', key('Space'));
    assert.equal(state.held('confirm'), false);
    state.press('confirm', key('Space'));
    state.press('move', key('KeyD'));
    assert.equal(state.held('confirm'), true);
    assert.equal(state.axis('move'), 1);
});
test('wildcard pointer conflicts reject without exposing partial routing', () => {
    const state = createActionState({ actions: { a: {}, b: {} } });
    replaceActionInputBindings(state, { a: [{ backend: 'dom', pointerId: '*' }] });
    assert.throws(
        () =>
            replaceActionInputBindings(state, {
                a: [{ backend: 'dom', pointerId: '*' }],
                b: [{ backend: 'dom', pointerId: 4 }],
            }),
        /conflicts/,
    );
    assert.deepEqual(state.actionsFor({ backend: 'dom', pointerId: 4 }), ['a']);
});
test('explicit device replacement between polls immediately retires the prior slot', () => {
    const win = new EventTarget();
    const oldWindow = globalThis.window;
    globalThis.window = win;
    try {
        const h = host();
        h.sample([pad(0), pad(1)]);
        h.sample([pad(0, 1), pad(1, 1)]);
        const change = new Event('gamepaddisconnected');
        Object.defineProperty(change, 'gamepad', { value: { index: 0 } });
        win.dispatchEvent(change);
        assert.equal(h.state.heldSources('jump').length, 1);
        h.sample([pad(0, 1), pad(1, 1)]);
        assert.equal(h.state.heldSources('jump').length, 1);
        h.sample([pad(0), pad(1, 1)]);
        h.sample([pad(0, 1), pad(1, 1)]);
        assert.equal(h.state.heldSources('jump').length, 2);
        win.dispatchEvent(new Event('blur'));
        assert.equal(h.state.held('jump'), false);
        h.input.dispose();
    } finally {
        if (oldWindow === undefined) delete globalThis.window;
        else globalThis.window = oldWindow;
    }
});
