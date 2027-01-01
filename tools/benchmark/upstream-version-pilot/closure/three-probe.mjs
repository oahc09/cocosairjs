import { REVISION, Color, OrthographicCamera, Scene, WebGLRenderer, NoToneMapping, SRGBColorSpace } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { selection, width, height, rendererIdentity, imageReceipt, publish, fail } from './shared.mjs';
let renderer, loaded, scene, receipt;
try {
    const input = selection();
    const expected = document.documentElement.dataset.revision;
    if (REVISION !== expected) throw Error('Pinned version mismatch');
    renderer = new WebGLRenderer({
        canvas: document.querySelector('canvas'),
        antialias: false,
        alpha: false,
        preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    renderer.toneMapping = NoToneMapping;
    renderer.outputColorSpace = SRGBColorSpace;
    scene = new Scene();
    scene.background = new Color(0);
    const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 4);
    camera.position.z = 2;
    loaded = await new GLTFLoader().loadAsync(input.url);
    scene.add(loaded.scene);
    renderer.render(scene, camera);
    const gl = renderer.getContext(),
        buffer = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, buffer);
    receipt = {
        engine: 'three',
        revision: REVISION,
        case: input.id,
        settings: {
            width,
            height,
            dpr: renderer.getPixelRatio(),
            toneMapping: renderer.toneMapping,
            outputColorSpace: renderer.outputColorSpace,
        },
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        ...rendererIdentity(gl),
        ...imageReceipt(buffer),
    };
} catch (error) {
    fail(error);
} finally {
    try {
        const owned = { geometry: new Set(), material: new Set(), texture: new Set() };
        loaded?.scene.traverse((n) => {
            if (n.isMesh) {
                owned.geometry.add(n.geometry);
                for (const m of Array.isArray(n.material) ? n.material : [n.material]) {
                    owned.material.add(m);
                    if (m.map) owned.texture.add(m.map);
                }
            }
        });
        for (const category of Object.values(owned)) for (const resource of category) resource.dispose();
        loaded?.scene.removeFromParent();
        renderer?.dispose();
        if (receipt)
            publish({
                ...receipt,
                disposed: Object.fromEntries(Object.entries(owned).map(([k, v]) => [k, v.size])),
                closed: true,
            });
    } catch (error) {
        fail(error);
    }
    window.g01Done = true;
}
