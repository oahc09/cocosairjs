import {
    createAirApp,
    Scene,
    Node,
    Camera,
    Layers,
    Color,
    Vec3,
    MeshRenderer,
    Material,
    utils,
    primitives,
    DirectionalLight,
} from './engine/cocosair.module.js';
import { initial, move, valid } from './rules.mjs';

const key = 'crystal-trail-v1';
const error = document.getElementById('error');
const score = document.getElementById('score');
let state = initial();
const raw = localStorage.getItem(key);
if (raw !== null) {
    try {
        const saved = JSON.parse(raw);
        if (!valid(saved)) throw Error('Invalid save');
        state = saved;
    } catch (_) {
        error.textContent = 'Invalid save. Restart to replace it.';
    }
}
try {
    const app = await createAirApp({ canvas: '#GameCanvas', renderer: 'webgl2' });
    const scene = new Scene('Crystal Trail');
    const cameraNode = new Node('Camera');
    scene.addChild(cameraNode);
    cameraNode.setPosition(new Vec3(0, 5, 9));
    cameraNode.lookAt(new Vec3(0, 0, 0));
    const camera = cameraNode.addComponent(Camera);
    camera.projection = Camera.ProjectionType.PERSPECTIVE;
    camera.clearFlags = Camera.ClearFlag.SOLID_COLOR;
    camera.clearColor = new Color(18, 28, 52, 255);
    camera.visibility = Layers.Enum.DEFAULT;
    const lightNode = new Node('Key');
    scene.addChild(lightNode);
    lightNode.setRotationFromEuler(-40, 25, 0);
    lightNode.addComponent(DirectionalLight).illuminance = 50000;
    function object(name, mesh, rgb, x, y, z) {
        const n = new Node(name);
        scene.addChild(n);
        n.layer = Layers.Enum.DEFAULT;
        n.setPosition(x, y, z);
        const r = n.addComponent(MeshRenderer);
        r.mesh = utils.createMesh(mesh);
        const mat = new Material();
        mat.initialize({ effectName: 'builtin-standard' });
        mat.setProperty('mainColor', new Color(...rgb, 255));
        r.setSharedMaterial(mat, 0);
        return n;
    }
    const x = (i) => (i - 1.5) * 1.7;
    const player = object('Explorer', primitives.sphere(0.42), [70, 210, 245], x(0), 0.6, 0);
    const crystals = [];
    for (let i = 0; i < 4; i++) {
        object('Tile ' + i, primitives.box({ width: 1.5, height: 0.2, length: 1.6 }), [64, 90, 119], x(i), -0.1, 0);
        if (i)
            crystals.push(
                object(
                    'Crystal ' + i,
                    primitives.box({ width: 0.45, height: 0.55, length: 0.45 }),
                    [245, 190, 63],
                    x(i),
                    0.35,
                    0,
                ),
            );
    }
    function render() {
        player.setPosition(x(state.position), 0.6, 0);
        crystals.forEach((n, i) => (n.active = i >= state.score));
        score.textContent = state.score === 3 ? 'Trail complete · 3 / 3' : 'Crystals · ' + state.score + ' / 3';
    }
    function commit(next) {
        try {
            localStorage.setItem(key, JSON.stringify(next));
            state = next;
            error.textContent = '';
            render();
        } catch (_) {
            error.textContent = 'Save failed; move not committed.';
        }
    }
    app.run(scene);
    render();
    const buttons = ['left', 'right', 'reset'].map((id) => document.getElementById(id));
    buttons[0].onclick = () => commit(move(state, -1));
    buttons[1].onclick = () => commit(move(state, 1));
    buttons[2].onclick = () => commit(initial());
    buttons.forEach((b) => (b.disabled = false));
    document.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault();
            commit(move(state, e.key === 'ArrowLeft' ? -1 : 1));
        }
    });
    // Read-only diagnostics, not a gameplay input path.
    window.__crystal = () => ({
        ...state,
        playerX: player.position.x,
        activeCrystals: crystals.filter((n) => n.active).length,
    });
} catch (e) {
    error.textContent = String(e);
    throw e;
}
