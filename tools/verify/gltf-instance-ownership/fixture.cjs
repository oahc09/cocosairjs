// Original procedural quad, 2x2 white/grey texels, and a one-second Y translation.
// All inputs are embedded here; there is no network or third-party asset dependency.
const { PNG } = require('pngjs');
const parts = {
    position: [-0.32, -0.32, 0, 0.32, -0.32, 0, -0.32, 0.32, 0, 0.32, 0.32, 0],
    normal: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
    uv: [0, 0, 1, 0, 0, 1, 1, 1],
    time: [0, 1],
    translations: [0, -0.4, 0, 0, 0.4, 0],
};
const sizes = [3, 3, 2, 1, 3];
const types = ['VEC3', 'VEC3', 'VEC2', 'SCALAR', 'VEC3'];
const views = [];
const segments = [];
let offset = 0;
for (const floats of Object.values(parts)) {
    const bytes = Buffer.alloc(floats.length * 4);
    floats.forEach((n, i) => bytes.writeFloatLE(n, i * 4));
    views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length });
    segments.push(bytes);
    offset += bytes.length;
}
const indices = Buffer.alloc(12);
[0, 1, 2, 1, 3, 2].forEach((n, i) => indices.writeUInt16LE(n, i * 2));
views.push({ buffer: 0, byteOffset: offset, byteLength: indices.length });
segments.push(indices);
const geometry = Buffer.concat(segments);
const accessors = sizes.map((size, i) => ({
    bufferView: i,
    componentType: 5126,
    count: views[i].byteLength / 4 / size,
    type: types[i],
}));
Object.assign(accessors[0], { min: [-0.32, -0.32, 0], max: [0.32, 0.32, 0] });
Object.assign(accessors[3], { min: [0], max: [1] });
accessors.push({ bufferView: 5, componentType: 5123, count: 6, type: 'SCALAR' });
const document = {
    asset: { version: '2.0' },
    extensionsUsed: ['KHR_materials_unlit'],
    buffers: [{ uri: '/owned.bin', byteLength: geometry.length }],
    bufferViews: views,
    accessors,
    images: [{ uri: '/owned.png' }],
    samplers: [{ magFilter: 9728, minFilter: 9728 }],
    textures: [{ source: 0, sampler: 0 }],
    materials: [
        {
            doubleSided: true,
            pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
            extensions: { KHR_materials_unlit: {} },
        },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 5, material: 0 }] }],
    nodes: [{ mesh: 0, name: 'Witness' }],
    scenes: [{ nodes: [0] }],
    scene: 0,
    animations: [
        {
            name: 'travel',
            samplers: [{ input: 3, output: 4, interpolation: 'LINEAR' }],
            channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }],
        },
    ],
};
const png = new PNG({ width: 2, height: 2 });
png.data = Buffer.from([255, 255, 255, 255, 150, 150, 150, 255, 150, 150, 150, 255, 255, 255, 255, 255]);
module.exports = {
    geometry,
    container: Buffer.from(JSON.stringify(document)),
    texture: PNG.sync.write(png),
};
