// Original legal glTF authored triangle. Mirrors the repo's legal morph POSITION
// accessor and SimpleSkin's 4-component joint/weight accessor contract, not any
// protected asset. No bbox or CPU image substitute.
export const positions = [-0.65, -0.5, 0, 0.65, -0.5, 0, -0.15, 0.55, 0];
export const delta = [0, 0, 0, 0, 0, 0, 0, 0, 0];
export function makeGLB(count) {
    if (!Number.isInteger(count) || count < 2 || count > 256) throw Error('legal glTF fixture requires 2..256 joints');
    const joints = [0, 0, 0, 0, 0, 0, 0, 0, 0, count - 1, 0, 0];
    const weights = [1, 0, 0, 0, 1, 0, 0, 0, 0.25, 0.75, 0, 0];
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
    prim.attributes.JOINTS_0 = add(new Uint16Array(joints), 'VEC4', 5123);
    prim.attributes.WEIGHTS_0 = add(new Float32Array(weights), 'VEC4', 5126);
    const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const bind = new Float32Array(count * 16);
    for (let j = 0; j < count; j++) bind.set(I, j * 16);
    const ib = add(bind, 'MAT4', 5126);
    d.scenes[0].nodes.push(1);
    d.nodes.push({ name: 'Joint_0', children: Array.from({ length: count - 1 }, (_, j) => j + 2) });
    for (let j = 1; j < count; j++) d.nodes.push({ name: 'Joint_' + j });
    d.skins = [{ joints: Array.from({ length: count }, (_, j) => j + 1), inverseBindMatrices: ib, skeleton: 1 }];
    d.nodes[0].skin = 0;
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
// Independent pure LBS: third vertex .25 fixed and .75 moving joint.
export function analyticVertices(w) {
    const out = positions.slice(),
        r = (w * 15 * Math.PI) / 180,
        x = positions[6],
        y = positions[7];
    out[6] = 0.25 * x + 0.75 * (x * Math.cos(r) - y * Math.sin(r) + 0.45 * w);
    out[7] = 0.25 * y + 0.75 * (x * Math.sin(r) + y * Math.cos(r) + 0.25 * w);
    return out;
}
export function expectedPalette(w) {
    const r = (w * 15 * Math.PI) / 180,
        c = Math.cos(r),
        s = Math.sin(r);
    return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, c, s, 0, 0.45 * w, -s, c, 0, 0.25 * w, 0, 0, 1, 0];
}
