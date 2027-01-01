// Original legal glTF authored triangle. Mirrors the repo's legal morph POSITION
// accessor and SimpleSkin's 4-component joint/weight accessor contract, not any
// protected asset. No bbox or CPU image substitute.
export const positions = [-0.65, -0.5, 0, 0.65, -0.5, 0, -0.15, 0.55, 0];
export const delta = [0, 0, 0, 0, 0, 0, 0.45, 0.25, 0];
export const joints = [0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0];
export const weights = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
export function makeGLB(kind) {
    const d = {
        asset: { version: '2.0' },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ name: 'Deforming triangle', mesh: 0 }],
        meshes: [],
        materials: [
            {
                doubleSided: true,
                pbrMetallicRoughness: { baseColorFactor: [0.73, 1, 0.5, 1], metallicFactor: 0, roughnessFactor: 1 },
                extensions: { KHR_materials_unlit: {} },
            },
        ],
        extensionsUsed: ['KHR_materials_unlit'],
        buffers: [{}],
        bufferViews: [],
        accessors: [],
    };
    const chunks = [];
    let offset = 0;
    function add(arr, type, componentType, min, max) {
        const bytes = new Uint8Array(arr.buffer),
            pad = (4 - ((offset + bytes.length) % 4)) % 4,
            view = d.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length }) - 1;
        chunks.push(bytes);
        offset += bytes.length;
        if (pad) {
            chunks.push(new Uint8Array(pad));
            offset += pad;
        }
        return (
            d.accessors.push({
                bufferView: view,
                type,
                componentType,
                count: arr.length / { VEC3: 3, VEC4: 4, SCALAR: 1, MAT4: 16 }[type],
                ...(min ? { min, max } : {}),
            }) - 1
        );
    }
    const pa = add(new Float32Array(positions), 'VEC3', 5126, [-0.65, -0.5, 0], [0.65, 0.55, 0]);
    const na = add(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 'VEC3', 5126),
        ia = add(new Uint16Array([0, 1, 2]), 'SCALAR', 5123);
    const prim = { attributes: { POSITION: pa, NORMAL: na }, indices: ia, material: 0 };
    const mesh = { primitives: [prim] };
    if (kind === 'morph') {
        prim.targets = [{ POSITION: add(new Float32Array(delta), 'VEC3', 5126, [0, 0, 0], [0.45, 0.25, 0]) }];
        mesh.weights = [0];
        d.nodes[0].weights = [0];
    } else if (kind === 'skin') {
        prim.attributes.JOINTS_0 = add(new Uint16Array(joints), 'VEC4', 5123);
        prim.attributes.WEIGHTS_0 = add(new Float32Array(weights), 'VEC4', 5126);
        const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
            ib = add(new Float32Array([...I, ...I]), 'MAT4', 5126);
        d.scenes[0].nodes.push(1);
        d.nodes.push({ name: 'Base joint', children: [2] }, { name: 'Moving joint' });
        d.skins = [{ joints: [1, 2], inverseBindMatrices: ib, skeleton: 1 }];
        d.nodes[0].skin = 0;
    } else throw Error('unknown deformation');
    d.meshes = [mesh];
    d.buffers[0].byteLength = offset;
    const j = new TextEncoder().encode(JSON.stringify(d)),
        n = (j.length + 3) & ~3,
        out = new ArrayBuffer(28 + n + offset),
        v = new DataView(out),
        w = new Uint8Array(out);
    v.setUint32(0, 0x46546c67, true);
    v.setUint32(4, 2, true);
    v.setUint32(8, out.byteLength, true);
    v.setUint32(12, n, true);
    v.setUint32(16, 0x4e4f534a, true);
    w.fill(32, 20, 20 + n);
    w.set(j, 20);
    v.setUint32(20 + n, offset, true);
    v.setUint32(24 + n, 0x004e4942, true);
    let i = 28 + n;
    for (const c of chunks) {
        w.set(c, i);
        i += c.length;
    }
    return out;
}
export function analyticVertices(w) {
    return positions.map((v, i) => v + delta[i] * w);
}
