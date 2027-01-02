import { Node } from '../../src/cocos/scene-graph/node';
import { Event } from '../../src/cocos/input/types/event/event';
import { CCObject } from '../../src/cocos/core/data/object';

const type = Node.EventType.TOUCH_START;
type Mode = 'ordinary' | 'stop' | 'immediate' | 'flag' | 'alias';
function run(phase: string, mode: Mode) {
    const root = new Node('root'),
        parent = new Node('parent'),
        leaf = new Node('leaf'),
        log: string[] = [];
    root.addChild(parent);
    parent.addChild(leaf);
    for (const node of [root, parent, leaf]) {
        for (const capture of [true, false]) {
            const key = node.name + (capture ? ':capture' : ':bubble');
            for (const n of [1, 2])
                node.on(
                    type,
                    (event: Event) => {
                        log.push(key + ':' + n);
                        if (n !== 1 || phase !== key) return;
                        if (mode === 'flag') event.propagationImmediateStopped = true;
                        else if (mode === 'alias') event.stopPropagationImmediate();
                        else if (mode === 'stop') event.stopPropagation();
                        else if (mode === 'immediate') event.stopImmediatePropagation();
                    },
                    undefined,
                    capture,
                );
        }
    }
    try {
        leaf.dispatchEvent(new Event(type, true));
        return log;
    } finally {
        root.destroy();
        CCObject._deferredDestroy();
    }
}
const phases = ['root:capture', 'parent:capture', 'leaf:capture', 'leaf:bubble', 'parent:bubble', 'root:bubble'];
const complete = phases.flatMap((key) => [key + ':1', key + ':2']);
test('uninterrupted propagation preserves both listeners in all six phases', () =>
    expect(run('', 'ordinary')).toEqual(complete));
test.each(phases)('immediate stop ends remaining listeners at %s', (key) => {
    expect(run(key, 'immediate')).toEqual(complete.slice(0, complete.indexOf(key + ':1') + 1));
});
test('documented stopPropagationImmediate alias stops the current listener list', () => {
    expect(run('leaf:capture', 'alias')).toEqual(complete.slice(0, complete.indexOf('leaf:capture:1') + 1));
});
test.each(phases)('the existing immediate flag also stops ancestor and sibling listeners at %s', (key) => {
    expect(run(key, 'flag')).toEqual(complete.slice(0, complete.indexOf(key + ':1') + 1));
});
test.each(phases)('ordinary stop retains listeners on the current Node at %s', (key) => {
    // Capture and bubble listeners at the target are the same current Node.
    const last = key === 'leaf:capture' ? 'leaf:bubble' : key;
    expect(run(key, 'stop')).toEqual(complete.slice(0, complete.indexOf(last + ':2') + 1));
});
test('generic Node.emit remains synchronous and does not interpret an arbitrary payload as a DOM Event', () => {
    const owner = new Node('plain'),
        seen: number[] = [];
    try {
        owner.on('result', () => seen.push(1));
        owner.on('result', () => seen.push(2));
        owner.emit('result', { propagationImmediateStopped: true });
        expect(seen).toEqual([1, 2]);
    } finally {
        owner.destroy();
        CCObject._deferredDestroy();
    }
});
