const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const path = require("node:path");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const source = readFileSync(
  path.resolve(__dirname, "../../src/pal/input/web/gamepad-input.js"),
  "utf8",
)
  .replace(/^import .*;$/gm, "")
  .replace("export class", "class");
function host() {
  const events = [];
  const ctx = {
    USE_XR: true,
    EventTarget: class {
      emit(type) {
        events.push(type);
      }
    },
    InputEventType: { GAMEPAD_CHANGE: "change" },
    EventGamepad: class {},
  };
  const G = runInNewContext(source + "\nGamepadInputDevice", ctx);
  // Supply the existing logical XR device. The constructor maps real inputs but
  // this witness exercises only the frame sampler and its delivery queue.
  G.xr = { _connected: true };
  const scan = (left, right) => {
    ctx.__globalXR = {
      webxrGamepadMap: new Map([
        ["left", left],
        ["right", right],
      ]),
    };
    const out = [];
    G._scanWebXRGamepads(out);
    return out;
  };
  return { G, scan, events };
}
const pad = (vals, axes = []) => ({
  buttons: vals.map((value) => ({ value })),
  axes,
});
test("shorter replacement produces a normal XR input frame and does not disconnect the other hand", () => {
  const { G, scan, events } = host();
  scan(pad([0, 0, 0], [0, 0, 0, 0]), pad([0, 0]));
  assert.equal(scan(pad([0], [0, 0]), pad([1, 0])).length, 1);
  assert.equal(G._cachedWebXRGamepadMap.get("right").buttons[0], 1);
  assert.equal(G.xr._connected, true);
  assert.deepEqual(events, []);
});
test("replacement with additional active control is visible immediately", () => {
  const { scan } = host();
  scan(pad([0], [0]));
  assert.equal(scan(pad([0, 1], [0, 0])).length, 1);
});
test("identical idle is quiet; held/released input preserves frame behavior", () => {
  const { scan } = host();
  assert.equal(scan(pad([0], [0])).length, 1);
  assert.equal(scan(pad([0], [0])).length, 0);
  assert.equal(scan(pad([1], [0])).length, 1);
  assert.equal(scan(pad([1], [0])).length, 1);
  assert.equal(scan(pad([0], [0])).length, 1);
  assert.equal(scan(pad([0], [0])).length, 0);
});
