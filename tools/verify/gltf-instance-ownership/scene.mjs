import {
    Animation,
    Camera,
    Color,
    GLTFLoader,
    MeshRenderer,
    Node,
    Scene,
    Vec3,
    Vec4,
    createAirApp,
    createStepClock,
    director,
} from '/sdk.mjs';

const app = await createAirApp({ canvas: '#GameCanvas', pixelRatioCap: 1 });
const clock = createStepClock();
clock.begin();
const scene = new Scene('glTF ownership witness');
const cameraNode = new Node('Camera');
scene.addChild(cameraNode);
cameraNode.setPosition(0, 0, 5);
cameraNode.lookAt(Vec3.ZERO);
const camera = cameraNode.addComponent(Camera);
camera.projection = Camera.ProjectionType.ORTHO;
camera.orthoHeight = 1.5;
camera.clearColor = new Color(12, 22, 34, 255);
director.runSceneImmediate(scene);

const attempts = new Map();
const instances = new Map();
let asset;
let shared;
let texture;
let mesh;
let animationClip;
let disposedMaterial;

function mount(id, x, model = asset) {
    const instance = model.instantiate();
    scene.addChild(instance.root);
    instance.root.setPosition(x, 0, 0);
    const renderer = instance.root.getComponentInChildren(MeshRenderer);
    const material = renderer.getMaterialInstance(0);
    const animation = instance.root.getComponent(Animation);
    const clip = instance.animations[0].name;
    instance.setAnimationLoop(true, clip);
    animation.play(clip);
    const state = animation.getState(clip);
    const record = {
        instance,
        renderer,
        material,
        state,
        model,
        owned: [model, model.materials[0], model.textures[0], model.meshes[0], model.animations[0]],
    };
    instances.set(id, record);
    return record;
}

function summarize(id) {
    const { instance, renderer, material, state, owned } = instances.get(id);
    const [, parent, image, geometry] = owned;
    const color = material.getProperty('albedo');
    return {
        valid: instance.root.isValid,
        mesh: renderer.mesh === geometry && geometry.isValid,
        texture: image.isValid,
        sharedMaterial: material.parent === parent && parent.isValid,
        color: [color.x, color.y, color.z, color.w],
        position: [renderer.node.position.x, renderer.node.position.y, renderer.node.position.z],
        time: state.time,
    };
}

window.ownership = {
    begin(id) {
        const control = new AbortController();
        const outcome = new GLTFLoader({
            signal: control.signal,
            request: { httpCache: 'no-store', headers: { 'X-AIR-ownership-fixture': id } },
        })
            .loadAsync('/owned.gltf')
            .then(
                (value) => ({ value }),
                (error) => {
                    console.error('probe load ' + id, error);
                    return { error: error.name };
                },
            );
        attempts.set(id, { control, outcome });
    },
    async abort(id) {
        const { control, outcome } = attempts.get(id);
        control.abort();
        const { value, error } = await outcome;
        if (value) value.destroy();
        return error ?? 'UNEXPECTED_RESOLVE';
    },
    async setup() {
        const { value, error } = await attempts.get('B').outcome;
        if (!value) throw new Error(`B failed: ${error}`);
        asset = value;
        [shared] = asset.materials;
        [mesh] = asset.meshes;
        [texture] = asset.textures;
        [animationClip] = asset.animations;
        const a = mount('A', -0.95);
        const b = mount('B', 0.95);
        a.material.setProperty('albedo', new Vec4(1, 0.04, 0.02, 1));
        b.material.setProperty('albedo', new Vec4(0.03, 1, 0.02, 1));
        await clock.step(0.25);
        const gl = document.querySelector('canvas').getContext('webgl2');
        const debug = gl.getExtension('WEBGL_debug_renderer_info');
        return {
            A: summarize('A'),
            B: summarize('B'),
            renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
            distinct: a.instance.root !== b.instance.root && a.state !== b.state && a.material !== b.material,
            refs: asset.refCount,
        };
    },
    async mutateA() {
        const { instance, material, state } = instances.get('A');
        material.setProperty('albedo', new Vec4(0.05, 0.08, 1, 1));
        instance.root.setPosition(-1.12, 0, 0);
        state.setTime(0.7);
        state.sample();
        await clock.step(0);
        return { A: summarize('A'), B: summarize('B') };
    },
    async disposeA() {
        const { instance, material } = instances.get('A');
        disposedMaterial = material;
        instance.dispose();
        instance.dispose();
        const firstDestroy = asset.destroy();
        let preventsInstantiation = false;
        try {
            asset.instantiate().dispose();
        } catch {
            preventsInstantiation = true;
        }
        await clock.step(0);
        await Promise.resolve();
        return {
            aDestroyed: !instance.root.isValid,
            aMaterialDestroyed: disposedMaterial.passes.length === 0,
            firstDestroy,
            preventsInstantiation,
            refs: asset.refCount,
            B: summarize('B'),
        };
    },
    async advanceB() {
        await clock.step(0.25);
        return summarize('B');
    },
    async finishShared() {
        instances.get('B').instance.dispose();
        await clock.step(0);
        await Promise.resolve();
        await clock.step(0);
        const released = [asset, shared, texture, mesh, animationClip].every((o) => !o.isValid);
        return released;
    },
    async setupIndependent() {
        const [cLoad, dLoad] = await Promise.all([attempts.get('C').outcome, attempts.get('D').outcome]);
        if (!cLoad.value || !dLoad.value) throw new Error('Both independent same-URL loads must succeed');
        const c = mount('C', -0.95, cLoad.value);
        const d = mount('D', 0.95, dLoad.value);
        c.material.setProperty('albedo', new Vec4(0.05, 0.08, 1, 1));
        d.material.setProperty('albedo', new Vec4(0.03, 1, 0.02, 1));
        await clock.step(0.25);
        return {
            C: summarize('C'),
            D: summarize('D'),
            distinctAssets: c.owned.every((resource, i) => resource && resource !== d.owned[i]),
            distinctInstances: c.state !== d.state && c.instance.root !== d.instance.root && c.material !== d.material,
        };
    },
    async disposeIndependent(id) {
        const record = instances.get(id);
        const requested = record.model.destroy();
        record.instance.dispose();
        await clock.step(0);
        await Promise.resolve();
        await clock.step(0);
        return (
            requested &&
            !record.instance.root.isValid &&
            record.material.passes.length === 0 &&
            record.owned.every((object) => !object.isValid)
        );
    },
    async advanceD() {
        await clock.step(0.25);
        return summarize('D');
    },
    inspectD() {
        return summarize('D');
    },
    async finish() {
        const released = await this.disposeIndependent('D');
        const close = await app.close();
        return { released, close: close.status };
    },
};
