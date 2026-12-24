const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const load = (file) =>
    fs
        .readFileSync(path.resolve(__dirname, '../../src/pal/input', file), 'utf8')
        .replace(/^import .*;$/gm, '')
        .replace(/\bexport class /g, 'class ');
function host() {
    let pads = [];
    const events = [];
    const ctx = {
        EventTarget: class {
            emit(kind, event) {
                events.push([kind, event.gamepad.deviceId, event.gamepad.connected]);
            }
        },
        EventGamepad: class {
            constructor(kind, gamepad) {
                this.gamepad = gamepad;
            }
        },
        InputEventType: { GAMEPAD_CHANGE: 'change' },
        USE_XR: false,
        Vec2: class {
            constructor(x, y) {
                this.x = x;
                this.y = y;
            }
        },
        Vec3: { ZERO: {} },
        Quat: { IDENTITY: {} },
        js: { array: { fastRemoveAt: (a, i) => a.splice(i, 1) } },
        navigator: { getGamepads: () => pads },
    };
    const Device = runInNewContext(
        load('input-source.js') + load('web/gamepad-input.js') + '\nGamepadInputDevice',
        ctx,
    );
    return {
        Device,
        events,
        scan: (list) => {
            pads = list;
            const devices = [];
            Device._scanWebGamepads(devices);
            return devices.map((d) => d.deviceId);
        },
    };
}
const pad = (index, buttons = [0, 0], axes = [0, 0]) => ({
    index,
    connected: true,
    buttons: buttons.map((value) => ({ value })),
    axes,
});
test('poll recovers missed connection, loss and reconnect without duplicate edges', () => {
    const h = host();
    assert.deepEqual(h.scan([pad(0)]), [0]);
    assert.deepEqual(h.scan([pad(0)]), []);
    assert.deepEqual(h.scan([null]), []);
    assert.deepEqual(h.scan([null]), []);
    assert.deepEqual(h.scan([pad(0, [1], [0.65])]), [0]);
    assert.deepEqual(h.events, [
        ['change', 0, true],
        ['change', 0, false],
        ['change', 0, true],
    ]);
});
test('same index shorter and longer layout dispatches, no missing-value exception', () => {
    const h = host();
    h.scan([pad(0, [1, 0], [0.65, 0])]);
    assert.deepEqual(h.scan([pad(0, [1], [0.65])]), [0]);
    assert.deepEqual(h.scan([pad(0, [1], [0.65])]), []);
    assert.deepEqual(h.scan([pad(0, [1, 0, 0], [0.65, 0])]), [0]);
});
test('live objects are snapshotted; independent pads retain ownership', () => {
    const h = host();
    const p = pad(0),
        q = pad(1);
    h.scan([p, q]);
    p.buttons[0].value = 1;
    assert.deepEqual(h.scan([p, q]), [0]);
    q.axes[0] = 0.65;
    assert.deepEqual(h.scan([null, q]), [1]);
    assert.deepEqual(h.events, [
        ['change', 0, true],
        ['change', 1, true],
        ['change', 0, false],
    ]);
    assert.equal(h.Device.all.length, 1);
    assert.equal(h.Device.all[0].deviceId, 1);
});

test('retired handles stay neutral after a different pad reuses the same index, on poll and explicit paths', () => {
    for (const mode of ['poll', 'explicit']) {
        const h = host();
        const original = pad(0, [0.2], [-0.3]);
        const other = pad(1, [0.4], [0.2]);
        h.scan([original, other]);
        const a = h.Device.all.find((device) => device.deviceId === 0);
        const c = h.Device.all.find((device) => device.deviceId === 1);
        assert.equal(a.buttonSouth.getValue(), 0.2);
        if (mode === 'explicit') h.Device._disconnectWebGamepad(0);
        h.scan([null, other]);
        assert.equal(a.connected, false);
        assert.equal(a.buttonSouth.getValue(), 0);
        const b = pad(0, [0.75], [0.6]);
        if (mode === 'explicit') h.Device._connectWebGamepad(b);
        h.scan([b, other]);
        assert.equal(a.buttonSouth.getValue(), 0);
        assert.equal(Math.abs(a.leftStick.getValue().x), 0);
        const current = h.Device.all.find((device) => device.deviceId === 0);
        assert.notEqual(current, a);
        assert.equal(current.buttonSouth.getValue(), 0.75);
        assert.equal(current.leftStick.getValue().x, 0.6);
        assert.equal(c.buttonSouth.getValue(), 0.4);
        assert.equal(c.leftStick.getValue().x, 0.2);
        assert.deepEqual(h.events, [
            ['change', 0, true],
            ['change', 1, true],
            ['change', 0, false],
            ['change', 0, true],
        ]);
    }
});
