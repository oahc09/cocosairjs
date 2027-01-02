// Original architectural geometry, shared by the real glTF scene and static first-hit voxel input.
// All units are meters; no imported reference assets or third-party artwork.
export const WATER_Y = 0.36,
    POOL_Z = 0.45,
    POOL_W = 6.6,
    POOL_D = 5.6,
    SEED = 20261231;
export const ABOVE = 1 << 3,
    BELOW = 1 << 4,
    SURFACE = 1 << 5,
    CAUSTIC = 1 << 6,
    HUD = 1 << 25;
export const palette = [
    { name: 'warm limestone', color: [0.53, 0.41, 0.24], roughness: 0.81, metallic: 0 },
    { name: 'pale plaster', color: [0.68, 0.64, 0.52], roughness: 0.92, metallic: 0 },
    { name: 'dark basalt', color: [0.13, 0.19, 0.2], roughness: 0.64, metallic: 0 },
    { name: 'brushed brass', color: [0.57, 0.32, 0.11], roughness: 0.29, metallic: 0.73 },
    { name: 'aquamarine tile', color: [0.04, 0.27, 0.27], roughness: 0.35, metallic: 0.05 },
    { name: 'sun lantern', color: [0.82, 0.63, 0.3], roughness: 0.44, metallic: 0, emission: [1, 0.65, 0.24] },
    { name: 'cool ceramic', color: [0.58, 0.73, 0.73], roughness: 0.63, metallic: 0 },
];
export function layout() {
    const rows = [],
        put = (name, p, s, material, layer = ABOVE, bake = true) => rows.push({ name, p, s, material, layer, bake });
    // Open-front, asymmetric bath laboratory / atrium. The pool has a recessed true floor and stone rim.
    put('West raised deck', [-4.15, 0.0, 0.45], [1.65, 0.68, 8.8], 0);
    put('East raised deck', [4.15, 0.0, 0.45], [1.65, 0.68, 8.8], 0);
    put('Rear travertine deck', [0, 0.0, -3.4], [6.6, 0.68, 2.55], 0);
    put('Front walkway', [0, 0.0, 4.0], [6.6, 0.68, 1.4], 0);
    put('Recessed pool basalt foundation', [0, -1.06, POOL_Z], [6.9, 0.42, 5.9], 2, BELOW);
    for (const sign of [-1, 1]) {
        put(
            (sign < 0 ? 'West' : 'East') + ' pool tile wall',
            [sign * 3.36, -0.32, POOL_Z],
            [0.12, 1.35, 5.65],
            4,
            BELOW,
        );
        put((sign < 0 ? 'West' : 'East') + ' brass lip', [sign * 3.34, 0.35, POOL_Z], [0.13, 0.12, 5.66], 3);
    }
    for (const sign of [-1, 1]) {
        put(
            (sign < 0 ? 'Rear' : 'Front') + ' pool end tile',
            [0, -0.32, POOL_Z + sign * 2.85],
            [6.62, 1.35, 0.12],
            4,
            BELOW,
        );
        put((sign < 0 ? 'Rear' : 'Front') + ' limestone lip', [0, 0.35, POOL_Z + sign * 2.85], [6.66, 0.12, 0.14], 0);
    }
    // Wall with five real open apertures, not a texture pretending to be a window.
    put('Rear lower masonry', [0, 0.85, -4.8], [10.4, 1.7, 0.35], 1);
    put('Rear upper lintel', [0, 4.68, -4.8], [10.4, 0.66, 0.4], 1);
    for (let i = 0; i < 6; i++) {
        const x = -4.72 + i * 1.88;
        put('Rear pilaster ' + i, [x, 2.9, -4.8], [0.43, 3.45, 0.49], 0);
        put('Bronze sill ' + i, [x, 0.99, -4.48], [0.55, 0.12, 0.31], 3);
    }
    put('West solid wall lower', [-5.05, 1.07, 0.0], [0.34, 2.14, 9.65], 1);
    put('West upper beam', [-5.05, 4.65, 0], [0.45, 0.52, 9.65], 0);
    for (const z of [-4.4, -2.05, 0.35, 2.75, 4.4]) {
        put('West mullion ' + z, [-5.05, 3.35, z], [0.42, 2.66, 0.48], 0);
    }
    // Slender columns and overhead fins cast readable directional structure without closing the camera view.
    for (const z of [-2.0, 1.75]) {
        put('East column ' + z, [4.63, 2.25, z], [0.42, 4.0, 0.42], 0);
        put('East column base ' + z, [4.63, 0.46, z], [0.64, 0.25, 0.64], 2);
        put('East brass capital ' + z, [4.63, 4.23, z], [0.61, 0.15, 0.61], 3);
    }
    for (const z of [-4, -1.5, 1.15]) {
        put('Roof warm fin ' + z, [-1.9, 4.78, z], [6.2, 0.18, 0.25], 0);
        put('Roof brass trim ' + z, [-1.9, 4.65, z], [6.2, 0.07, 0.09], 3);
    }
    // Bright narrow luminaire accents, surrounding art display and submerged marker mosaic.
    for (const x of [-3.8, 3.8]) {
        put('Plinth ' + x, [x, 0.5, -2.75], [0.72, 0.35, 0.8], 2);
        put('Vertical lantern ' + x, [x, 1.07, -2.75], [0.11, 0.8, 0.11], 5);
        put('Lantern cap ' + x, [x, 1.5, -2.75], [0.26, 0.09, 0.26], 3);
    }
    put('Sun dial sculpture pedestal', [-2.12, 0.55, -3.95], [0.82, 0.44, 0.82], 2);
    put('Sun dial sculpture', [-2.12, 1.35, -3.95], [0.34, 1.25, 0.34], 3);
    put('Tide reference pillar', [1.88, 0.85, -3.9], [0.38, 1.1, 0.38], 6);
    // Non-static inspection marker over the pool's back edge, deliberately omitted from static irradiance input.
    put('Moving inspection float', [0.8, 0.68, -1.3], [0.43, 0.22, 0.43], 3, ABOVE, false);
    for (let i = 0; i < 7; i++) {
        put('Submerged datum tile ' + i, [-2.55 + i * 0.85, -0.72, POOL_Z], [0.48, 0.12, 0.72], 6, BELOW, false);
    }
    return rows;
}

/** One legal glTF binary, generated from the same engine-owned unit-box geometry.
 *  Separate meshes/materials select real opaque physical glTF shading.
 */
export function makeHallGLB(geometry, rows) {
    const typed = [
        new Float32Array(geometry.positions),
        new Float32Array(geometry.normals),
        new Float32Array(geometry.uvs),
        new Uint16Array(geometry.indices),
    ];
    const views = [],
        accessors = [],
        lengths = [3, 3, 2, 1],
        types = ['VEC3', 'VEC3', 'VEC2', 'SCALAR'];
    let bytes = 0;
    for (let i = 0; i < typed.length; i++) {
        views.push({ buffer: 0, byteOffset: bytes, byteLength: typed[i].byteLength, target: i === 3 ? 34963 : 34962 });
        accessors.push({
            bufferView: i,
            componentType: i === 3 ? 5123 : 5126,
            count: typed[i].length / lengths[i],
            type: types[i],
            ...(i === 0 ? { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] } : {}),
        });
        bytes = (bytes + typed[i].byteLength + 3) & ~3;
    }
    const bin = new Uint8Array(bytes);
    typed.forEach((a, i) => bin.set(new Uint8Array(a.buffer), views[i].byteOffset));
    const materials = palette.map((m) => ({
        name: m.name,
        alphaMode: 'OPAQUE',
        pbrMetallicRoughness: {
            baseColorFactor: [...m.color, 1],
            metallicFactor: m.metallic,
            roughnessFactor: m.roughness,
        },
        ...(m.emission
            ? { emissiveFactor: m.emission, extensions: { KHR_materials_emissive_strength: { emissiveStrength: 3 } } }
            : {}),
    }));
    const meshes = materials.map((m, i) => ({
        name: m.name + ' unit box',
        primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: i }],
    }));
    const nodes = rows.map((row) => ({ name: row.name, mesh: row.material, translation: row.p, scale: row.s }));
    const document = {
        asset: { version: '2.0', generator: 'Original Sunlit Water Laboratory' },
        extensionsUsed: ['KHR_materials_emissive_strength'],
        scene: 0,
        scenes: [{ name: 'Original architecture', nodes: nodes.map((_, i) => i) }],
        nodes,
        meshes,
        materials,
        buffers: [{ byteLength: bin.length }],
        bufferViews: views,
        accessors,
    };
    const json = new TextEncoder().encode(JSON.stringify(document)),
        size = (json.length + 3) & ~3,
        result = new ArrayBuffer(28 + size + bytes),
        v = new DataView(result),
        u = new Uint8Array(result);
    v.setUint32(0, 0x46546c67, true);
    v.setUint32(4, 2, true);
    v.setUint32(8, result.byteLength, true);
    v.setUint32(12, size, true);
    v.setUint32(16, 0x4e4f534a, true);
    u.fill(32, 20, 20 + size);
    u.set(json, 20);
    v.setUint32(20 + size, bytes, true);
    v.setUint32(24 + size, 0x004e4942, true);
    u.set(bin, 28 + size);
    return result;
}

/** Static, sampled authored geometry, not a dynamic lighting solver.
 *  Unit-cell occupancy uses object AABB centers; outgoing radiance estimated from palette and one static sun.
 */
export function voxelInput(rows) {
    const size = [24, 14, 24],
        voxelSize = 0.5,
        worldOrigin = [-6, -1.5, -6],
        solid = new Uint8Array(size[0] * size[1] * size[2]),
        radiance = new Float32Array(solid.length * 3);
    const boxes = rows.filter((row) => row.bake);
    for (let z = 0; z < size[2]; z++)
        for (let y = 0; y < size[1]; y++)
            for (let x = 0; x < size[0]; x++) {
                const p = [x, y, z].map((n, i) => worldOrigin[i] + voxelSize * (n + 0.5)),
                    k = x + size[0] * (y + size[1] * z);
                const hit = boxes.find((b) => p.every((v, i) => Math.abs(v - b.p[i]) <= b.s[i] / 2));
                if (hit) {
                    solid[k] = 1;
                    const m = palette[hit.material];
                    radiance.set(
                        m.color.map((v, i) =>
                            Math.fround(v * (p[1] > 2.5 ? 0.72 : 0.38) + (m.emission?.[i] ?? 0) * 0.5),
                        ),
                        k * 3,
                    );
                }
            }
    // Regular free-space grid over the pool AND actual visible PBR deck and walls.
    // The original 3x2x3 pool-only grid had zero visible GI response because all opaque receivers were outside its half-cell support.
    // No occupied probe is silently moved.
    const probeSize = [5, 3, 5],
        probeOrigin = [4.5, 4.5, 3.5],
        probeStep = [4.5, 3.5, 4];
    for (let z = 0; z < probeSize[2]; z++)
        for (let y = 0; y < probeSize[1]; y++)
            for (let x = 0; x < probeSize[0]; x++) {
                const p = [x, y, z].map((n, i) => Math.floor(probeOrigin[i] + n * probeStep[i]));
                if (solid[p[0] + size[0] * (p[1] + size[1] * p[2])])
                    throw Error('authored GI probe unexpectedly inside solid ' + p);
            }
    return {
        size,
        solid,
        radiance,
        sky: [0.34, 0.42, 0.54],
        probeSize,
        probeOrigin,
        probeStep,
        worldOrigin,
        voxelSize,
        samples: 128,
    };
}

// World-scale bevels and physically derived small stone micro-normals. All
// authored data is deterministic and original, embedded as ordinary glTF.
export function bevelBox(size, radius) {
    const h = size.map((v) => v / 2);
    const r = Math.min(radius, Math.min(...h) * 0.4);
    const positions = [],
        normals = [],
        tangents = [],
        uvs = [],
        indices = [];
    const axes = [
        [0, 1, 2, 1],
        [0, 2, 1, -1],
        [1, 2, 0, 1],
        [1, 0, 2, -1],
        [2, 0, 1, 1],
        [2, 1, 0, -1],
    ];
    const grid = (a) => [-a, -a + 0.35 * r, -a + r, a - r, a - 0.35 * r, a];
    for (const [axis, u, v, direction] of axes) {
        const a = grid(h[u]),
            b = grid(h[v]),
            offset = positions.length / 3,
            n = a.length;
        for (const y of b) {
            for (const x of a) {
                const q = [0, 0, 0];
                q[axis] = h[axis] * direction;
                q[u] = x;
                q[v] = y;
                const inner = q.map((p, i) => Math.max(-h[i] + r, Math.min(h[i] - r, p)));
                const d = q.map((p, i) => p - inner[i]),
                    len = Math.hypot(...d);
                const normal = d.map((p) => p / len);
                positions.push(...inner.map((p, i) => p + normal[i] * r));
                normals.push(...normal);
                const tangent = normal.map((p, i) => +(i === u) - p * normal[u]),
                    tl = Math.hypot(...tangent);
                tangents.push(...tangent.map((p) => p / tl), 1);
                uvs.push(x * 0.8, y * 0.8);
            }
        }
        for (let y = 0; y < b.length - 1; ++y) {
            for (let x = 0; x < n - 1; ++x) {
                const i = offset + y * n + x;
                indices.push(i, i + 1, i + n, i + 1, i + n + 1, i + n);
            }
        }
    }
    return { positions, normals, tangents, uvs, indices };
}

async function stoneMaps(index) {
    const N = 128,
        h = new Float32Array(N * N);
    // Periodic height, multi-scale smooth mineral pattern with directional
    // bedding. Derivatives are computed from the exact same scalar field.
    const hash = (x, y, n) => {
        const k = Math.sin((((x % n) + n) % n) * 127.1 + (((y % n) + n) % n) * 311.7 + index * 53.4) * 43758.5453123;
        return k - Math.floor(k);
    };
    function noise(x, y, n) {
        const ix = Math.floor(x),
            iy = Math.floor(y),
            fx = x - ix,
            fy = y - iy;
        const u = fx * fx * (3 - 2 * fx),
            v = fy * fy * (3 - 2 * fy);
        return (
            (hash(ix, iy, n) * (1 - u) + hash(ix + 1, iy, n) * u) * (1 - v) +
            (hash(ix, iy + 1, n) * (1 - u) + hash(ix + 1, iy + 1, n) * u) * v
        );
    }
    for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++) {
            const u = x / N,
                v = y / N,
                broad = noise(u * 4, v * 4, 4),
                fine = noise(u * 16, v * 16, 16);
            const bedding =
                0.5 + 0.5 * Math.sin(Math.PI * 2 * (v * 5 + Math.sin(u * Math.PI * 2) * 0.22 + broad * 0.27));
            h[x + y * N] = 0.53 * broad + 0.3 * bedding + 0.17 * fine;
        }
    async function png(kind) {
        const canvas = document.createElement('canvas');
        canvas.width = N;
        canvas.height = N;
        const ctx = canvas.getContext('2d'),
            im = ctx.createImageData(N, N);
        const at = (x, y) => h[((x + N) % N) + ((y + N) % N) * N];
        for (let y = 0; y < N; y++)
            for (let x = 0; x < N; x++) {
                const i = (x + y * N) * 4,
                    f = at(x, y),
                    v = Math.round(255 * (0.82 + 0.18 * f));
                if (kind === 'albedo') {
                    im.data[i] = v;
                    im.data[i + 1] = v;
                    im.data[i + 2] = v;
                } else {
                    const dx = (at(x + 1, y) - at(x - 1, y)) * 3.2,
                        dy = (at(x, y + 1) - at(x, y - 1)) * 3.2,
                        len = Math.hypot(dx, dy, 1);
                    im.data[i] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
                    im.data[i + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
                    im.data[i + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
                }
                im.data[i + 3] = 255;
            }
        ctx.putImageData(im, 0, 0);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
        if (!blob) throw Error('original stone texture encoding failed');
        return new Uint8Array(await blob.arrayBuffer());
    }
    return Promise.all([png('albedo'), png('normal')]);
}

export async function makeCraftedHallGLB(rows) {
    const views = [],
        accessors = [],
        chunks = [],
        images = [],
        textures = [],
        materials = [],
        meshes = [],
        nodes = [];
    let bytes = 0;
    function view(array, target) {
        const data = new Uint8Array(array.buffer, array.byteOffset, array.byteLength),
            index = views.length;
        views.push({ buffer: 0, byteOffset: bytes, byteLength: data.length, ...(target ? { target } : {}) });
        chunks.push({ offset: bytes, data });
        bytes = (bytes + data.length + 3) & ~3;
        return index;
    }
    function attribute(values, size, type, extra = {}) {
        const a = new Float32Array(values),
            index = accessors.length;
        accessors.push({ bufferView: view(a, 34962), componentType: 5126, count: a.length / size, type, ...extra });
        return index;
    }
    function indexAccessor(values) {
        const a = new Uint16Array(values),
            index = accessors.length;
        accessors.push({ bufferView: view(a, 34963), componentType: 5123, count: a.length, type: 'SCALAR' });
        return index;
    }
    for (const [i, m] of palette.entries()) {
        const pbrMetallicRoughness = {
            baseColorFactor: [...m.color, 1],
            metallicFactor: m.metallic,
            roughnessFactor: i === 0 ? 0.62 : i === 3 ? 0.26 : m.roughness,
        };
        const material = {
            name: m.name,
            alphaMode: 'OPAQUE',
            pbrMetallicRoughness,
            ...(m.emission
                ? {
                      emissiveFactor: m.emission,
                      extensions: { KHR_materials_emissive_strength: { emissiveStrength: 3 } },
                  }
                : {}),
        };
        if ([0, 1, 2, 4, 6].includes(i)) {
            const maps = await stoneMaps(i);
            for (const [kind, data] of maps.entries()) {
                const t = textures.length;
                images.push({
                    name: m.name + (kind ? ' micro-normal' : ' albedo'),
                    bufferView: view(data),
                    mimeType: 'image/png',
                });
                textures.push({ sampler: 0, source: images.length - 1 });
                if (kind) material.normalTexture = { index: t, scale: i === 1 ? 0.35 : 0.55 };
                else pbrMetallicRoughness.baseColorTexture = { index: t };
            }
        }
        materials.push(material);
    }
    for (const row of rows) {
        const radius = row.material === 3 ? 0.028 : row.material === 5 ? 0.025 : 0.062;
        const g = bevelBox(row.s, radius),
            position = attribute(g.positions, 3, 'VEC3', {
                min: row.s.map((v) => -v / 2),
                max: row.s.map((v) => v / 2),
            });
        const normal = attribute(g.normals, 3, 'VEC3'),
            tangent = attribute(g.tangents, 4, 'VEC4'),
            uv = attribute(g.uvs, 2, 'VEC2');
        meshes.push({
            name: row.name + ' metric bevel',
            primitives: [
                {
                    attributes: { POSITION: position, NORMAL: normal, TANGENT: tangent, TEXCOORD_0: uv },
                    indices: indexAccessor(g.indices),
                    material: row.material,
                },
            ],
        });
        nodes.push({ name: row.name, mesh: meshes.length - 1, translation: row.p });
    }
    const document = {
        asset: { version: '2.0', generator: 'Original textured bevel hall' },
        extensionsUsed: ['KHR_materials_emissive_strength'],
        scene: 0,
        scenes: [{ name: 'Original architecture', nodes: nodes.map((_, i) => i) }],
        nodes,
        meshes,
        materials,
        images,
        textures,
        samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
        buffers: [{ byteLength: bytes }],
        bufferViews: views,
        accessors,
    };
    const json = new TextEncoder().encode(JSON.stringify(document)),
        size = (json.length + 3) & ~3,
        result = new ArrayBuffer(28 + size + bytes),
        v = new DataView(result),
        u = new Uint8Array(result);
    v.setUint32(0, 0x46546c67, true);
    v.setUint32(4, 2, true);
    v.setUint32(8, result.byteLength, true);
    v.setUint32(12, size, true);
    v.setUint32(16, 0x4e4f534a, true);
    u.fill(32, 20, 20 + size);
    u.set(json, 20);
    v.setUint32(20 + size, bytes, true);
    v.setUint32(24 + size, 0x004e4942, true);
    for (const chunk of chunks) u.set(chunk.data, 28 + size + chunk.offset);
    return result;
}
