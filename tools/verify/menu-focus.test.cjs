const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const Module = require('node:module');
const filename = path.resolve(__dirname, '../../src/air/input/menu-focus.ts');
const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const instance = new Module(filename, module);
instance.require = (name) =>
    name.endsWith('/button')
        ? { Button: { EventType: { CLICK: 'click' } } }
        : name.endsWith('/object')
          ? { isValid: (o) => !!o && !o.destroyed }
          : require(name);
instance._compile(code, filename);
const { createMenuFocus } = instance.exports;
const item = (id, command = () => {}) => {
    const listeners = new Set();
    const node = {
        activeInHierarchy: true,
        on(_, fn) {
            listeners.add(fn);
        },
        off(_, fn) {
            listeners.delete(fn);
        },
        click() {
            for (const fn of [...listeners]) fn();
        },
        listeners,
    };
    return { id, button: { node, enabledInHierarchy: true, interactable: true }, activate: command };
};
const press = (action, source = { backend: 'dom', physicalCode: 'Enter' }) => ({ action, kind: 'press', source });
const tick = (...transitions) => ({ transitions, pressed: [], released: [] });
const host = () => {
    const history = [];
    const menu = createMenuFocus({ focusChanged: (it, layer) => history.push([layer, it?.id ?? null]) });
    return { menu, history };
};
test('confirm opening a child consumes only one command even if multiple source edges arrive', () => {
    const { menu } = host();
    let opens = 0,
        applies = 0;
    const child = { id: 'child', items: [item('apply', () => applies++)] };
    menu.open({
        id: 'root',
        items: [
            item('settings', () => {
                opens++;
                menu.open(child);
            }),
        ],
    });
    menu.consume(tick(press('confirm'), press('confirm', { backend: 'manual', physicalCode: 'pad' })));
    assert.equal(opens, 1);
    assert.equal(applies, 0);
    assert.equal(menu.focusedId, 'apply');
    menu.consume(tick({ action: 'confirm', kind: 'release', source: { backend: 'dom', physicalCode: 'Enter' } }));
    assert.equal(applies, 0);
    menu.consume(tick(press('confirm')));
    assert.equal(applies, 1);
});
test('native click and mapped pointer press invoke one command; pointer on inactive layer ignored', () => {
    const { menu } = host();
    let count = 0;
    const first = item('first', () => count++);
    menu.open({ id: 'root', items: [first] });
    first.button.node.click();
    menu.consume(tick(press('confirm', { backend: 'dom', pointerId: 1 })));
    assert.equal(count, 1);
    menu.open({ id: 'child', items: [item('second')] });
    first.button.node.click();
    assert.equal(count, 1);
});
test('back routes only current layer and restores logical identity after a rebuild', () => {
    const { menu } = host();
    let parent = 0,
        child = 0;
    const root = {
        id: 'root',
        items: [item('a'), item('settings')],
        initial: 'settings',
        fallback: 'a',
        back: () => parent++,
    };
    menu.open(root);
    menu.open({
        id: 'child',
        items: [item('apply')],
        back: () => {
            child++;
            menu.close();
        },
    });
    const replaced = { ...root, items: [item('settings'), item('a')] };
    menu.replace(replaced);
    menu.consume(tick(press('back'), press('back', { backend: 'manual', physicalCode: 'pad' })));
    assert.equal(child, 1);
    assert.equal(parent, 0);
    assert.equal(menu.layerId, 'root');
    assert.equal(menu.focusedId, 'settings');
    assert.equal(root.items[1].button.node.listeners.size, 0);
});
test('fallback skips disabled, hidden and destroyed; none clears focus', () => {
    const { menu } = host();
    const settings = item('settings'),
        a = item('a'),
        disabled = item('disabled'),
        hidden = item('hidden');
    disabled.button.interactable = false;
    hidden.button.node.activeInHierarchy = false;
    menu.open({ id: 'root', items: [settings, disabled, hidden, a], initial: 'settings', fallback: 'a' });
    menu.open({ id: 'child', items: [item('apply')] });
    settings.button.destroyed = true;
    menu.close();
    assert.equal(menu.focusedId, 'a');
    a.button.enabledInHierarchy = false;
    menu.refresh();
    assert.equal(menu.focusedId, null);
});
test('invalidated focused control cannot activate fallback on the same confirm', () => {
    const { menu } = host();
    let n = 0;
    const a = item('a', () => n++),
        b = item('b', () => n++);
    menu.open({ id: 'root', items: [a, b], initial: 'a', fallback: 'b' });
    a.button.interactable = false;
    menu.consume(tick(press('confirm')));
    assert.equal(n, 0);
    assert.equal(menu.focusedId, 'b');
    menu.consume(tick(press('confirm')));
    assert.equal(n, 1);
});
test('duplicate items, cross-layer ownership rejected without modifying active menu', () => {
    const { menu } = host();
    const a = item('a');
    menu.open({ id: 'root', items: [a] });
    assert.throws(() => menu.open({ id: 'child', items: [a] }), /already owned/);
    assert.throws(() => menu.replace({ id: 'root', items: [a, item('a')] }), /duplicate/);
    assert.equal(menu.focusedId, 'a');
    menu.dispose();
    assert.equal(a.button.node.listeners.size, 0);
    assert.throws(() => menu.open({ id: 'new', items: [] }), /disposed/);
});
