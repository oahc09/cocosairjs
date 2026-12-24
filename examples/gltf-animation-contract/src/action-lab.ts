// R03: actual native animation states and gameplay marker admission.
import {
    createAirApp,
    createStepClock,
    Scene,
    Node,
    Camera,
    DirectionalLight,
    Color,
    Vec3,
    Vec4,
    Component,
    Animation,
    GLTFLoader,
    MeshRenderer,
    Material,
    primitives,
    utils,
} from 'cocosair';

const app = await createAirApp({
    canvas: document.querySelector('#GameCanvas') as HTMLCanvasElement,
    renderer: 'webgl2',
});
const scene = new Scene('character-action-lab');
scene.globals.ambient.skyColor = new Vec4(0.65, 0.7, 0.8, 1);
const cameraNode = new Node('Camera');
scene.addChild(cameraNode);
cameraNode.setPosition(0, 2.3, 8);
cameraNode.lookAt(new Vec3(0, 1, 0));
const camera = cameraNode.addComponent(Camera);
camera.clearFlags = Camera.ClearFlag.SOLID_COLOR;
camera.clearColor = new Color(25, 34, 48, 255);
const lightNode = new Node('Key');
scene.addChild(lightNode);
lightNode.setRotationFromEuler(-45, -40, 0);
lightNode.addComponent(DirectionalLight).illuminance = 50000;
const floor = new Node('Ground');
scene.addChild(floor);
const mr = floor.addComponent(MeshRenderer);
const floorMesh = utils.createMesh(primitives.plane({ width: 20, length: 20, widthSegments: 1, lengthSegments: 1 }));
mr.mesh = floorMesh;
const material = new Material();
material.initialize({ effectName: 'builtin-standard' });
material.setProperty('albedo', new Color(80, 96, 112, 255));
mr.material = material;
const modelURL = new URL('assets/Fox.glb', document.baseURI).href;
const response = await fetch(modelURL);
if (!response.ok) throw Error('Fox asset HTTP ' + response.status);
const asset = await new GLTFLoader().parseAsync(await response.arrayBuffer(), modelURL);
asset.addRef();
const a = asset.instantiate(),
    b = asset.instantiate();
const aa = a.root.getComponent(Animation)!,
    ba = b.root.getComponent(Animation)!;
const names = { idle: 'Survey', walk: 'Walk', dash: 'Run' } as const;
type Action = keyof typeof names;
const clip = (action: Action) => a.animations.find((c) => c.name === names[action])!;
for (const action of Object.keys(names) as Action[]) if (!clip(action)) throw Error('Missing real clip ' + action);
const records: { action: Action; accepted: boolean; state: Action; epoch: number; kind: string }[] = [];
let current: Action = 'idle',
    epoch = 0,
    acceptedDash = 0,
    closed = false,
    paused = false,
    returnPending = false,
    dashMarked = false;
const counters = { finish: 0, loopWalk: 0, ignoredFinish: 0 };
const animations = aa.clips.slice();
// Bind authored gameplay markers to this isolated parsed asset, before the native states are initialized on scene attach.
clip('walk').events = [{ frame: clip('walk').duration * 0.4, func: 'onLabMarker', params: ['walk'] }];
clip('dash').events = [{ frame: clip('dash').duration * 0.5, func: 'onLabMarker', params: ['dash'] }];
aa.clips = animations;
class Markers extends Component {
    onLabMarker(action: Action): void {
        // Native outgoing clips sample during fades. Only the admitted logical action may cause gameplay effects.
        const accepted = !closed && !paused && current === action && (action !== 'dash' || !dashMarked);
        records.push({ action, accepted, state: current, epoch, kind: 'marker' });
        if (accepted && action === 'dash') {
            dashMarked = true;
            acceptedDash++;
        }
        if (accepted && action === 'walk') counters.loopWalk++;
    }
}
a.root.addComponent(Markers);
for (const [n, i] of [
    [a, -2],
    [b, 2],
] as const) {
    n.root.setPosition(i, 0, 0);
    n.root.setScale(0.035, 0.035, 0.035);
    scene.addChild(n.root);
}
a.setAnimationLoop(true, names.idle);
a.setAnimationLoop(true, names.walk);
a.setAnimationLoop(false, names.dash);
b.setAnimationLoop(true);
function select(action: Action, fade = 0.25): void {
    if (closed || paused || action === current) return;
    // Current logical owner changes synchronously, before outgoing clip events can be delivered.
    current = action;
    epoch++;
    returnPending = false;
    dashMarked = false;
    // A rapid re-entry can target a still-playing outgoing native state. Native crossFade
    // intentionally reuses that state's time; a new logical action must instead start at zero.
    // Use the public immediate play route for this case, preserving normal fade for fresh states.
    if (action === 'dash' && aa.getState(names[action]).isPlaying) aa.play(names[action]);
    else aa.crossFade(names[action], fade);
}
aa.on(Animation.EventType.FINISHED, (_type, state) => {
    if (state?.name !== names.dash) return;
    if (!closed && current === 'dash') {
        counters.finish++;
        returnPending = true;
    } else counters.ignoredFinish++;
});
const clock = createStepClock();
class Observer extends Component {
    update(): void {
        if (returnPending && !paused && !closed) {
            returnPending = false;
            select('idle');
        }
        document.querySelector('#status')!.textContent =
            'A ' +
            current +
            ' · dash effects ' +
            acceptedDash +
            ' · walk markers ' +
            counters.loopWalk +
            ' · completed ' +
            counters.finish;
    }
}
const observer = new Node('Observer');
scene.addChild(observer);
observer.addComponent(Observer);
function pose(root: Node): number[] {
    const values: number[] = [];
    for (const path of asset.skeletons[0].joints) {
        const joint = root.getChildByPath(path)!;
        const p = joint.position,
            r = joint.rotation;
        values.push(p.x, p.y, p.z, r.x, r.y, r.z, r.w);
    }
    return values;
}
function snapshot() {
    const states = Object.fromEntries(
        (Object.keys(names) as Action[]).map((action) => {
            const s = aa.getState(names[action]);
            return [
                action,
                {
                    time: s.time,
                    weight: s.weight,
                    current: s.current,
                    playing: s.isPlaying,
                    paused: s.isPaused,
                    duration: s.duration,
                },
            ];
        }),
    );
    return {
        current,
        epoch,
        acceptedDash,
        counters: { ...counters },
        records: records.slice(),
        states,
        paused,
        closed,
        bTime: ba.getState(names.walk).time,
        aPose: pose(a.root),
        bPose: pose(b.root),
        sharedMesh:
            a.root.getComponentsInChildren(MeshRenderer)[0].mesh ===
            b.root.getComponentsInChildren(MeshRenderer)[0].mesh,
        joints: asset.skeletons[0].joints.length,
    };
}
const listenerScope = new AbortController();
const listenerOptions = { signal: listenerScope.signal };
for (const action of Object.keys(names) as Action[])
    document.querySelector('#' + action)!.addEventListener('click', () => select(action), listenerOptions);
document.querySelector('#interrupt')!.addEventListener('click', () => select('idle', 0.6), listenerOptions);
document.querySelector('#pause')!.addEventListener(
    'click',
    () => {
        if (!closed && !paused) {
            paused = true;
            aa.pause();
        }
    },
    listenerOptions,
);
document.querySelector('#resume')!.addEventListener(
    'click',
    () => {
        if (!closed && paused) {
            paused = false;
            aa.resume();
        }
    },
    listenerOptions,
);
const ownedResources = [
    asset,
    ...asset.meshes,
    ...asset.materials,
    ...asset.textures,
    ...asset.skeletons,
    ...asset.animations,
    ...asset.images,
    floorMesh,
    material,
];
if (!app.session || !app.close) throw Error('This lab requires the application ownership and close lifecycle.');
app.session.own(() => {
    closed = true;
    listenerScope.abort();
    // Session callbacks may run after native scene teardown. Only release owned assets here.
    asset.destroy();
    asset.decRef(false);
    floorMesh.destroy();
    material.destroy();
}, 'character-action-lab-owned-resources');
let release: unknown = null;
async function close() {
    if (closed) return;
    closed = true;
    clock.end();
    // Stop live states and dispose the instances before the runtime destroys their components.
    a.dispose();
    b.dispose();
    const receipt = await app.close!();
    release = {
        ...receipt,
        ownedResourceCount: ownedResources.length,
        ownedStillValid: ownedResources.filter((r) => r.isValid).length,
        controlsReleased: listenerScope.signal.aborted,
    };
    document.querySelector('#status')!.textContent = 'Scene closed';
}
document.querySelector('#close')!.addEventListener('click', () => void close(), listenerOptions);
app.run(scene);
aa.play(names.idle);
ba.play(names.walk);
Object.assign(window, {
    __actionLab: {
        snapshot,
        begin: () => clock.begin(),
        step: async (dt: number, count = 1) => {
            for (let i = 0; i < count; i++) await clock.step(dt);
            return snapshot();
        },
        release: () => release,
    },
    __appReady: true,
});
