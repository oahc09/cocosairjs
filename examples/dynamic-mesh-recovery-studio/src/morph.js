// Original generated two-target glTF from independent-morph-layout, kept as a standalone recipe.
export function authoredGLTF() {
    const arrays = [
        new Float32Array([-0.18, -0.18, 0, 0.18, -0.18, 0, 0, 0.18, 0]),
        new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
        new Float32Array([0.25, 0, 0, 0.25, 0, 0, 0.25, 0, 0]),
        new Float32Array([0, 0.25, 0, 0, 0.25, 0, 0, 0.25, 0]),
        new Float32Array([0, 0.2, 0, 0, 0.2, 0, 0, 0.2, 0]),
        new Uint16Array([0, 1, 2]),
    ];
    let offset = 0;
    const views = arrays.map((a) => {
        const v = { buffer: 0, byteOffset: offset, byteLength: a.byteLength };
        offset += a.byteLength;
        return v;
    });
    const bytes = new Uint8Array(offset);
    arrays.forEach((a, i) => bytes.set(new Uint8Array(a.buffer), views[i].byteOffset));
    const accessors = arrays.map((a, i) => ({
        bufferView: i,
        componentType: i === 5 ? 5123 : 5126,
        count: 3,
        type: i === 5 ? 'SCALAR' : 'VEC3',
    }));
    accessors[0].min = [-0.18, -0.18, 0];
    accessors[0].max = [0.18, 0.18, 0];
    accessors[2].min = [0.25, 0, 0];
    accessors[2].max = [0.25, 0, 0];
    accessors[3].min = [0, 0.25, 0];
    accessors[3].max = [0, 0.25, 0];
    return JSON.stringify({
        asset: { version: '2.0', generator: 'CocosAirJS authored morph test' },
        extensionsUsed: ['KHR_materials_unlit'],
        buffers: [
            {
                byteLength: bytes.length,
                uri: 'data:application/octet-stream;base64,' + btoa(String.fromCharCode(...bytes)),
            },
        ],
        bufferViews: views,
        accessors,
        materials: [
            { extensions: { KHR_materials_unlit: {} }, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1] } },
        ],
        meshes: [
            {
                weights: [0, 0],
                primitives: [
                    {
                        attributes: { POSITION: 0, NORMAL: 1 },
                        indices: 5,
                        material: 0,
                        targets: [{ POSITION: 2 }, { POSITION: 3, NORMAL: 4 }],
                    },
                ],
            },
        ],
        nodes: [{ mesh: 0 }],
        scenes: [{ nodes: [0] }],
        scene: 0,
    });
}
