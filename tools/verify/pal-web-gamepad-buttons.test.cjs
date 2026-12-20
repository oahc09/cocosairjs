const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const loadSource = (file) =>
    readFileSync(path.resolve(__dirname, '../../src/pal/input', file), 'utf8')
        .replace(/^import .*;$/gm, '')
        .replace(/\bexport class /g, 'class ');

function host(...pads) {
    const ctx = {
        EventTarget: class {},
        USE_XR: false,
        Vec2: class {
            constructor(x, y) {
                this.x = x;
                this.y = y;
            }
        },
        Vec3: { ZERO: {} },
        Quat: { IDENTITY: {} },
        navigator: { getGamepads: () => pads },
    };
    return runInNewContext(
        loadSource('input-source.js') + loadSource('web/gamepad-input.js') + '\nGamepadInputDevice',
        ctx,
    );
}

const pad = (index, values, axes = []) => ({
    index,
    buttons: values.map((value) => ({ value })),
    axes,
});

test('missing buttons are neutral for a two-button, one-axis web controller', () => {
    const Device = host(pad(0, [1, 0.25], [-0.5]));
    const device = new Device(0);
    assert.equal(device.buttonSouth.getValue(), 1);
    assert.equal(device.buttonEast.getValue(), 0.25);
    for (const name of [
        'buttonWest',
        'buttonNorth',
        'buttonL1',
        'buttonL2',
        'buttonL3',
        'buttonR1',
        'buttonR2',
        'buttonR3',
        'buttonShare',
        'buttonOptions',
    ]) {
        assert.equal(device[name].getValue(), 0, name);
    }
    for (const name of ['up', 'down', 'left', 'right']) {
        assert.equal(device.dpad[name].getValue(), 0, name);
    }
    assert.equal(device.leftStick.getValue().x, -0.5);
});

test('complete layouts retain analog values and use the selected controller', () => {
    const controls = Array(17).fill(0);
    controls[6] = 0.6;
    controls[15] = 0.8;
    const Device = host(pad(0, controls), pad(1, [0.4]));
    assert.equal(new Device(0).buttonL2.getValue(), 0.6);
    assert.equal(new Device(0).dpad.getValue().x, 0.8);
    assert.equal(new Device(1).buttonSouth.getValue(), 0.4);
});

test('a missing controller is neutral without clearing another controller', () => {
    const Device = host(null, pad(1, [1]));
    assert.equal(new Device(0).buttonSouth.getValue(), 0);
    assert.equal(new Device(0).dpad.up.getValue(), 0);
    assert.equal(new Device(1).buttonSouth.getValue(), 1);
});
