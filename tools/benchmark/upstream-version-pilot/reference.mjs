// Closed, synthetic fixture. No user-supplied model URL, assets or network host.
import { REVISION, Color, OrthographicCamera, Scene, WebGLRenderer } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
try {
    if (REVISION !== new URLSearchParams(location.search).get('revision')) throw Error('Wrong package revision');
    const positions = new Float32Array([-0.8, -0.8, 0, 0.8, -0.8, 0, 0, 0.8, 0]);
    const bin = btoa(String.fromCharCode(...new Uint8Array(positions.buffer)));
    const model = {
        asset: { version: '2.0' },
        extensionsUsed: ['KHR_materials_unlit'],
        buffers: [{ uri: 'data:application/octet-stream;base64,' + bin, byteLength: positions.byteLength }],
        bufferViews: [{ buffer: 0, byteLength: positions.byteLength }],
        accessors: [
            { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-0.8, -0.8, 0], max: [0.8, 0.8, 0] },
        ],
        materials: [
            { pbrMetallicRoughness: { baseColorFactor: [0, 1, 0, 1] }, extensions: { KHR_materials_unlit: {} } },
        ],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
        nodes: [{ mesh: 0 }],
        scenes: [{ nodes: [0] }],
        scene: 0,
    };
    const loaded = await new GLTFLoader().parseAsync(JSON.stringify(model), '');
    const canvas = document.querySelector('canvas');
    const renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false });
    const scene = new Scene();
    scene.background = new Color(0);
    scene.add(loaded.scene);
    const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 4);
    camera.position.z = 2;
    renderer.render(scene, camera);
    const gl = renderer.getContext();
    const center = new Uint8Array(4),
        edge = new Uint8Array(4);
    gl.readPixels(48, 48, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, center);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, edge);
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const receipt = {
        revision: REVISION,
        center: [...center],
        edge: [...edge],
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        viewport: [canvas.width, canvas.height],
        renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null,
    };
    loaded.scene.traverse((n) => {
        if (n.isMesh) {
            n.geometry.dispose();
            n.material.dispose();
        }
    });
    renderer.dispose();
    window.referenceReceipt = {
        ...receipt,
        ok:
            receipt.calls === 1 &&
            receipt.triangles === 1 &&
            center[1] > 245 &&
            center[0] < 10 &&
            center[2] < 10 &&
            edge[0] === 0 &&
            edge[1] === 0 &&
            edge[2] === 0,
    };
} catch (error) {
    window.referenceReceipt = { ok: false, error: String(error) };
}
