import { Animation, type GLTFInstance } from 'cocosair';

interface Condition {
    name: string;
    mode: 'If' | 'IfNot' | 'Greater' | 'Less' | 'Equals' | 'NotEqual';
    threshold: number;
}
interface Transition {
    to: string;
    fade: number;
    exitTime: number;
    conditions: Condition[];
}
interface State {
    name: string;
    clip: string;
    speed: number;
    loop: boolean;
    edges: Transition[];
}
export interface AnimationTable {
    initialState: string;
    states: State[];
}

/** One layer, ordered transitions, plain clips. The native Animation drives every pose. */
export function bindAnimationTable(instance: GLTFInstance, table: AnimationTable) {
    const animation = instance.root.getComponent(Animation);
    if (!animation || !instance.root.activeInHierarchy) throw Error('Mount the instance in a running scene first');
    const states = new Map(table.states.map((s) => [s.name, s]));
    const params = new Map<string, boolean | number>();
    function enter(name: string, fade: number) {
        const next = states.get(name);
        if (!next) throw Error('Unknown state: ' + name);
        const state = animation!.getState(next.clip);
        if (!state) throw Error('Missing animation clip: ' + next.clip);
        instance.setAnimationLoop(next.loop, next.clip);
        state.speed = next.speed;
        animation!.crossFade(next.clip, fade);
        return next;
    }
    let current = enter(table.initialState, 0);
    function matches(c: Condition) {
        const v = params.get(c.name);
        if (v === undefined) return false;
        switch (c.mode) {
            case 'If':
                return v === true;
            case 'IfNot':
                return v === false;
            case 'Greater':
                return typeof v === 'number' && v > c.threshold;
            case 'Less':
                return typeof v === 'number' && v < c.threshold;
            case 'Equals':
                return v === c.threshold;
            case 'NotEqual':
                return typeof v === 'number' && v !== c.threshold;
        }
    }
    return {
        get state() {
            return current.name;
        },
        set(name: string, value: number | boolean) {
            if (typeof value !== 'boolean' && !Number.isFinite(value)) throw Error('Invalid parameter: ' + name);
            params.set(name, value);
        },
        /** Call once per simulation step. No implicit time advancement. */
        update() {
            const state = animation.getState(current.clip);
            if (state.isPaused) return;
            const edge = current.edges.find(
                (e) =>
                    (e.exitTime < 0 || Math.abs(state.time) >= state.duration * e.exitTime) &&
                    e.conditions.every(matches),
            );
            if (edge) current = enter(edge.to, edge.fade);
        },
    };
}
