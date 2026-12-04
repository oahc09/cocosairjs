import * as C from 'cocosair';
import { createFeedback } from './feedback.mjs';
import { SIMULATION, DISPLAY } from './shaders.mjs';
document.body.dataset.progress = 'boot';
const app = await C.createAirApp({
    canvas: '#GameCanvas',
    container: '#stage',
    screenMode: 'container',
    pixelRatioCap: 2,
});
document.body.dataset.progress = 'app';
const scene = new C.Scene('Codevember GPU feedback controls');
C.director.root.pipeline.pipelineSceneData.isHDR = false;
app.run(scene);
const clock = C.createStepClock({ frameRate: 60 });
clock.begin();
let field = createFeedback(scene, SIMULATION, DISPLAY),
    mode = 0,
    busy = false,
    closed = false;
async function exclusive(action) {
    if (closed || busy) throw Error('feedback host unavailable');
    busy = true;
    try {
        return await action();
    } finally {
        busy = false;
    }
}
async function write(options) {
    field.arm({ mode, ...options });
    try {
        await clock.step(1 / 60);
    } finally {
        field.settle();
    }
    return field.info();
}
document.body.dataset.progress = 'initial';
const initial = await write({ resetSeed: 37 });
const status = document.querySelector('#status');
const ignite = document.querySelector('#ignite');
const reset = document.querySelector('#reset');
const setTick = (info) => {
    status.textContent = `Dissolve · tick ${info.step} · seed ${info.seed}`;
};
const ready = () => {
    ignite.disabled = reset.disabled = false;
};
const interact = async (event, action) => {
    if (!event.isTrusted || busy || closed) return;
    ignite.disabled = reset.disabled = true;
    try {
        setTick(await exclusive(action));
    } catch (error) {
        status.textContent = String(error);
        console.error(error);
    } finally {
        ready();
    }
};
ignite.addEventListener(
    'click',
    (event) =>
        void interact(event, async () => {
            let info;
            for (let i = 0; i < 8; i++) info = await write({});
            return info;
        }),
);
reset.addEventListener(
    'click',
    (event) =>
        void interact(event, async () => {
            const info = await write({ mode: 0, resetSeed: 37 });
            mode = 0;
            return info;
        }),
);
setTick(initial);
ready();
if (new URLSearchParams(location.search).has('verify'))
    window.feedbackProbe = {
        initial,
        reset: (which, seed) =>
            exclusive(async () => {
                if (!Number.isInteger(which) || which < 0 || which > 2) throw Error('unknown field mode');
                const info = await write({ mode: which, resetSeed: seed });
                mode = which;
                return info;
            }),
        step: (action, wrongHistory = false) => exclusive(() => write({ action, wrongHistory })),
        pause: () =>
            exclusive(async () => {
                field.clearSequence();
                await clock.step(0);
                return field.info();
            }),
        read: () => exclusive(() => Array.from(field.read())),
        recreate: () =>
            exclusive(async () => {
                const old = field;
                old.dispose();
                old.dispose();
                let retiredReadRejected = false;
                try {
                    old.read();
                } catch (e) {
                    retiredReadRejected = e.message === 'feedback disposed';
                }
                const retired = old.info();
                field = createFeedback(scene, SIMULATION, DISPLAY);
                mode = 0;
                return { retired, retiredReadRejected, replacement: await write({ resetSeed: 37 }) };
            }),
        close: () =>
            exclusive(async () => {
                field.dispose();
                const retired = field.info();
                closed = true;
                clock.end();
                await app.close();
                return retired;
            }),
    };
