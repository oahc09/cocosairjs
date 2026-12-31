// Original UV geometry and procedural textures. Real glTF extensions select the native physical effect.
const clamp = (x) => Math.min(1, Math.max(0, x));
export function textures() {
    const n = 64,
        height = new Uint8Array(n * n * 4),
        base = height.slice(),
        normal = height.slice();
    const f = (u, v) => {
        const d = Math.abs(Math.sin(u * Math.PI * 5) * Math.sin(v * Math.PI * 5));
        return 0.15 + 0.83 * clamp((d - 0.13) * 1.7);
    };
    for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++) {
            const i = 4 * (y * n + x),
                u = x / n,
                v = y / n,
                h = f(u, v);
            height.set([h * 255, h * 255, h * 255, 255], i);
            base.set([30 + 160 * h, 45 + 106 * h, 48 + 62 * h, 255], i);
            const dx = (f(u + 0.008, v) - f(u - 0.008, v)) * 3,
                dy = (f(u, v + 0.008) - f(u, v - 0.008)) * 3,
                l = Math.hypot(dx, dy, 1);
            normal.set([255 * (0.5 - (0.5 * dx) / l), 255 * (0.5 - (0.5 * dy) / l), 255 * (0.5 + 0.5 / l), 255], i);
        }
    return [height, base, normal];
}
export const swatches = [
    { label: '01 / Sandblasted silver', color: [0.64, 0.71, 0.77, 1], metal: 1, rough: 0.62 },
    {
        label: '02 / Porcelain dielectric',
        color: [0.55, 0.26, 0.13, 1],
        metal: 0,
        rough: 0.26,
        ext: { KHR_materials_ior: { ior: 1.51 } },
    },
    {
        label: '03 / Clear-coated lacquer',
        color: [0.24, 0.032, 0.028, 1],
        metal: 0.15,
        rough: 0.43,
        ext: { KHR_materials_clearcoat: { clearcoatFactor: 1, clearcoatRoughnessFactor: 0.12 } },
    },
    {
        label: '04 / Burnished bronze',
        color: [0.64, 0.32, 0.13, 1],
        metal: 1,
        rough: 0.27,
        ext: { KHR_materials_anisotropy: { anisotropyStrength: 0.87, anisotropyRotation: 0.45 } },
    },
    {
        label: '05 / Velvet sheen',
        color: [0.15, 0.028, 0.08, 1],
        metal: 0,
        rough: 0.5,
        ext: { KHR_materials_sheen: { sheenColorFactor: [0.9, 0.15, 0.3], sheenRoughnessFactor: 0.35 } },
    },
    {
        label: '06 / Thin-film oxide',
        color: [0.31, 0.39, 0.45, 1],
        metal: 0.25,
        rough: 0.22,
        ext: {
            KHR_materials_iridescence: {
                iridescenceFactor: 1,
                iridescenceIor: 1.8,
                iridescenceThicknessMinimum: 100,
                iridescenceThicknessMaximum: 350,
            },
        },
    },
    {
        label: '07 / Parallax relief',
        color: [1, 1, 1, 1],
        metal: 0.5,
        rough: 0.4,
        tile: true,
        ext: {
            AIR_materials_parallax_occlusion: {
                heightTexture: { index: 0 },
                heightScale: 0.13,
                minLayers: 12,
                maxLayers: 32,
            },
        },
    },
    {
        label: '08 / Retroreflector',
        color: [0.31, 0.6, 0.23, 1],
        metal: 0.45,
        rough: 0.32,
        ext: { KHR_materials_retroreflection: { retroreflectionFactor: 0.9 } },
    },
];
export function model(items) {
    const d = {
        asset: { version: '2.0' },
        scene: 0,
        scenes: [{ nodes: [] }],
        nodes: [],
        materials: [],
        meshes: [],
        buffers: [{}],
        bufferViews: [],
        accessors: [],
        extensionsUsed: [],
        extensionsRequired: [],
        samplers: [{ magFilter: 9729, minFilter: 9729, wrapS: 33071, wrapT: 33071 }],
        textures: [0, 1, 2].map(() => ({ sampler: 0, extensions: { AIR_owned_material_lab_texture: {} } })),
    };
    d.extensionsUsed.push('AIR_owned_material_lab_texture');
    const chunks = [];
    let len = 0;
    function accessor(a, type, component, min, max) {
        const bytes = new Uint8Array(a.buffer),
            offset = len;
        chunks.push(bytes);
        len += bytes.length;
        const pad = (4 - (len % 4)) % 4;
        if (pad) {
            chunks.push(new Uint8Array(pad));
            len += pad;
        }
        const bv = d.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length }) - 1;
        return (
            d.accessors.push({
                bufferView: bv,
                type,
                componentType: component,
                count: a.length / { VEC3: 3, VEC4: 4, VEC2: 2, SCALAR: 1 }[type],
                ...(min ? { min, max } : {}),
            }) - 1
        );
    }
    function sphere() {
        const p = [],
            n = [],
            uv = [],
            t = [],
            ind = [],
            S = 48,
            R = 32;
        for (let j = 0; j <= R; j++)
            for (let i = 0; i <= S; i++) {
                const v = j / R,
                    u = i / S,
                    b = v * Math.PI,
                    a = u * Math.PI * 2,
                    x = Math.sin(b) * Math.cos(a),
                    y = Math.cos(b),
                    z = Math.sin(b) * Math.sin(a);
                p.push(x, y, z);
                n.push(x, y, z);
                uv.push(u, v);
                t.push(-Math.sin(a), 0, Math.cos(a), -1);
            }
        for (let j = 0; j < R; j++)
            for (let i = 0; i < S; i++) {
                const a = j * (S + 1) + i,
                    b = a + S + 1;
                ind.push(a, a + 1, b, b, a + 1, b + 1);
            }
        return { p, n, uv, t, ind };
    }
    const plane = {
        p: [-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0],
        n: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
        uv: [0, 1, 1, 1, 0, 0, 1, 0],
        t: [1, 0, 0, -1, 1, 0, 0, -1, 1, 0, 0, -1, 1, 0, 0, -1],
        ind: [0, 1, 2, 1, 3, 2],
    };
    function pack(g) {
        return {
            attributes: {
                POSITION: accessor(new Float32Array(g.p), 'VEC3', 5126, [-1, -1, -1], [1, 1, 1]),
                NORMAL: accessor(new Float32Array(g.n), 'VEC3', 5126),
                TEXCOORD_0: accessor(new Float32Array(g.uv), 'VEC2', 5126),
                TANGENT: accessor(new Float32Array(g.t), 'VEC4', 5126),
            },
            indices: accessor(new Uint16Array(g.ind), 'SCALAR', 5123),
        };
    }
    const s = pack(sphere()),
        p = pack(plane);
    items.forEach((x, i) => {
        const ext = x.ext || {};
        for (const k of Object.keys(ext)) {
            if (!d.extensionsUsed.includes(k)) {
                d.extensionsUsed.push(k);
                d.extensionsRequired.push(k);
            }
        }
        d.materials.push({
            name: x.label,
            doubleSided: true,
            pbrMetallicRoughness: {
                baseColorFactor: x.color,
                metallicFactor: x.metal,
                roughnessFactor: x.rough,
                ...(x.tile ? { baseColorTexture: { index: 1 } } : {}),
            },
            ...(x.tile ? { normalTexture: { index: 2 } } : {}),
            extensions: ext,
        });
        d.meshes.push({ primitives: [{ ...(x.tile ? p : s), material: i }] });
        d.nodes.push({ name: x.label, mesh: i });
        d.scenes[0].nodes.push(i);
    });
    d.buffers[0].byteLength = len;
    const j = new TextEncoder().encode(JSON.stringify(d)),
        size = (j.length + 3) & ~3,
        result = new ArrayBuffer(28 + size + len),
        v = new DataView(result),
        w = new Uint8Array(result);
    v.setUint32(0, 0x46546c67, true);
    v.setUint32(4, 2, true);
    v.setUint32(8, result.byteLength, true);
    v.setUint32(12, size, true);
    v.setUint32(16, 0x4e4f534a, true);
    w.fill(32, 20, 20 + size);
    w.set(j, 20);
    v.setUint32(20 + size, len, true);
    v.setUint32(24 + size, 0x004e4942, true);
    let at = 28 + size;
    for (const chunk of chunks) {
        w.set(chunk, at);
        at += chunk.length;
    }
    return result;
}
