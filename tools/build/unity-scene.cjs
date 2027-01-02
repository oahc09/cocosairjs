// Convert the selected hierarchy exported by tools/unity/Editor/AirSceneExporter.cs to a self-contained GLB.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { buildManifest, packageFiles, writeChanged } = require('./game-asset-manifest.cjs');

function convertScene(source) {
    assert(source.version === 1 && source.nodes?.length, 'Expected AIR hierarchy v1');
    const warnings = [...(source.warnings || [])];
    const gltf = {
        asset: { version: '2.0', generator: 'Cocos AIR Unity bridge' },
        scene: 0,
        scenes: [{ nodes: [] }],
        nodes: [],
        meshes: [],
        materials: [],
        images: [],
        textures: [],
        skins: [],
        animations: [],
        bufferViews: [],
        accessors: [],
    };
    const chunks = [];
    let offset = 0;
    function append(bytes) {
        const view = gltf.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length }) - 1;
        const padding = (4 - (bytes.length % 4)) % 4;
        chunks.push(bytes, Buffer.alloc(padding));
        offset += bytes.length + padding;
        return view;
    }
    function numeric(values, size, label) {
        assert(
            Array.isArray(values) &&
                values.length === size &&
                values.every((v) => Number.isFinite(Math.fround(v)) && typeof v === 'number'),
            'Invalid ' + label,
        );
        return values;
    }
    function index(value, count) {
        assert(Number.isInteger(value) && value >= 0 && value < count, 'Index out of range: ' + value);
        return value;
    }
    function accessor(values, type, count, componentType = 5126, bounds = false) {
        const stride = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
        numeric(values, count * stride, type);
        const data =
            componentType === 5126
                ? new Float32Array(values)
                : componentType === 5123
                  ? new Uint16Array(values)
                  : new Uint32Array(values);
        const record = { type, count, componentType, bufferView: append(Buffer.from(data.buffer)) };
        if (bounds) {
            record.min = Array.from(data.subarray(0, stride));
            record.max = record.min.slice();
            data.forEach((v, i) => {
                const c = i % stride;
                record.min[c] = Math.min(record.min[c], v);
                record.max[c] = Math.max(record.max[c], v);
            });
        }
        return gltf.accessors.push(record) - 1;
    }
    function mirror(values, stride = 3) {
        return values.map((v, i) => (i % stride === 0 ? -v : v));
    }
    function rotations(values) {
        const out = values.slice();
        for (let i = 0; i < out.length; i += 4) {
            const n = Math.hypot(...values.slice(i, i + 4));
            assert(n > 0, 'Invalid quaternion');
            for (let j = 0; j < 4; j++) out[i + j] = (values[i + j] * (j === 1 || j === 2 ? -1 : 1)) / n;
        }
        return out;
    }
    function unit(v) {
        assert(Number.isFinite(v) && v >= 0 && v <= 1, 'Material factor outside [0,1]');
        return v;
    }
    for (const mat of source.materials || []) {
        const pbr = {
            baseColorFactor: numeric(mat.color, 4, 'color').map(unit),
            metallicFactor: unit(mat.metallic),
            roughnessFactor: 1 - unit(mat.smoothness),
        };
        if (mat.png) {
            const bytes = Buffer.from(mat.png, 'base64');
            assert(bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')), 'Invalid PNG header');
            const image = gltf.images.push({ mimeType: 'image/png', bufferView: append(bytes) }) - 1;
            pbr.baseColorTexture = { index: gltf.textures.push({ source: image }) - 1 };
        }
        warnings.push(
            mat.name +
                ': approximated ' +
                mat.shader +
                ' as opaque metallic-roughness; only base map and scalar factors exported',
        );
        gltf.materials.push({ name: mat.name, pbrMetallicRoughness: pbr });
    }
    for (const [i, item] of source.nodes.entries()) {
        const node = {
            name: item.name,
            translation: mirror(numeric(item.position, 3, 'position')),
            rotation: rotations(numeric(item.rotation, 4, 'rotation')),
            scale: numeric(item.scale, 3, 'scale'),
        };
        if (item.parent === -1) gltf.scenes[0].nodes.push(i);
        else {
            const parent = gltf.nodes[index(item.parent, i)];
            (parent.children ??= []).push(i);
        }
        gltf.nodes.push(node);
        if (!item.parts?.length) continue;
        const count = item.positions.length / 3;
        assert(Number.isInteger(count) && count > 0, 'Invalid positions');
        const attributes = { POSITION: accessor(mirror(item.positions), 'VEC3', count, 5126, true) };
        if (item.normals?.length) attributes.NORMAL = accessor(mirror(item.normals), 'VEC3', count);
        // Both position reflection and the UV V flip reverse tangent handedness.
        if (item.tangents?.length) attributes.TANGENT = accessor(mirror(item.tangents, 4), 'VEC4', count);
        if (item.uv?.length)
            attributes.TEXCOORD_0 = accessor(
                item.uv.map((v, k) => (k % 2 ? 1 - v : v)),
                'VEC2',
                count,
            );
        if (item.bones?.length) {
            const joints = item.bones.map((b) => index(b, source.nodes.length));
            assert(new Set(joints).size === joints.length && joints.length <= 65536, 'Invalid skin joints');
            item.joints.forEach((j) => index(j, joints.length));
            attributes.JOINTS_0 = accessor(item.joints, 'VEC4', count, 5123);
            const weights = numeric(item.weights, 4 * count, 'skin weights').slice();
            for (let k = 0; k < weights.length; k += 4) {
                const sum = weights.slice(k, k + 4).reduce((a, b) => a + unit(b), 0);
                assert(sum > 0, 'Unweighted vertex');
                for (let j = k; j < k + 4; j++) weights[j] /= sum;
            }
            attributes.WEIGHTS_0 = accessor(weights, 'VEC4', count);
            const matrices = numeric(item.bindPoses, joints.length * 16, 'bind poses').map((v, k) => {
                const firstRow = k % 4 === 0;
                const firstColumn = k % 16 < 4;
                return firstRow !== firstColumn ? -v : v;
            });
            node.skin = gltf.skins.push({ joints, inverseBindMatrices: accessor(matrices, 'MAT4', joints.length) }) - 1;
        }
        const primitives = item.parts.map((part) => {
            assert(part.indices.length > 0 && part.indices.length % 3 === 0, 'Expected triangle indices');
            const indices = part.indices.map((v) => index(v, count));
            for (let k = 0; k < indices.length; k += 3)
                [indices[k + 1], indices[k + 2]] = [indices[k + 2], indices[k + 1]];
            const primitive = {
                attributes,
                indices: accessor(indices, 'SCALAR', indices.length, count > 65535 ? 5125 : 5123),
            };
            if (part.material !== -1) primitive.material = index(part.material, gltf.materials.length);
            return primitive;
        });
        node.mesh = gltf.meshes.push({ primitives }) - 1;
    }
    for (const clip of source.clips || []) {
        const n = clip.times.length;
        assert(
            n > 1 && clip.times.every((v, i) => v >= 0 && (!i || Math.fround(v) > Math.fround(clip.times[i - 1]))),
            'Invalid clip time',
        );
        const input = accessor(clip.times, 'SCALAR', n, 5126, true);
        const channels = [],
            samplers = [],
            seen = new Set();
        for (const t of clip.tracks) {
            const node = index(t.node, gltf.nodes.length);
            assert(!seen.has(node), 'Duplicate animation track');
            seen.add(node);
            for (const [path, values, type] of [
                ['translation', mirror(t.position), 'VEC3'],
                ['rotation', rotations(numeric(t.rotation, n * 4, 'rotation')), 'VEC4'],
                ['scale', t.scale, 'VEC3'],
            ]) {
                const output = accessor(values, type, n);
                channels.push({
                    sampler: samplers.push({ input, output, interpolation: 'LINEAR' }) - 1,
                    target: { node, path },
                });
            }
        }
        assert(channels.length, 'Empty animation clip');
        gltf.animations.push({ name: clip.name, channels, samplers });
    }
    const clips = new Set(gltf.animations.map((clip) => clip.name));
    assert(clips.size === gltf.animations.length, 'Duplicate clip name');
    let controller;
    if (source.states?.length) {
        const names = new Set(source.states.map((s) => s.name));
        assert(names.size === source.states.length && names.has(source.initialState), 'Invalid controller state names');
        const modes = new Set(['If', 'IfNot', 'Greater', 'Less', 'Equals', 'NotEqual']);
        for (const state of source.states) {
            assert(
                state.name && clips.has(state.clip) && Number.isFinite(state.speed) && typeof state.loop === 'boolean',
                'Invalid state: ' + state.name,
            );
            for (const edge of state.edges) {
                assert(
                    names.has(edge.to) &&
                        Number.isFinite(edge.fade) &&
                        edge.fade >= 0 &&
                        Number.isFinite(edge.exitTime) &&
                        (edge.exitTime === -1 || edge.exitTime >= 0),
                    'Invalid transition: ' + state.name,
                );
                for (const condition of edge.conditions)
                    assert(
                        condition.name && modes.has(condition.mode) && Number.isFinite(condition.threshold),
                        'Invalid controller condition',
                    );
            }
        }
        controller = { initialState: source.initialState, states: source.states };
    }
    assert(gltf.meshes.length, 'No exportable meshes');
    for (const key of Object.keys(gltf)) if (Array.isArray(gltf[key]) && !gltf[key].length) delete gltf[key];
    gltf.buffers = [{ byteLength: offset }];
    const json = Buffer.from(JSON.stringify(gltf));
    const length = json.length + ((4 - (json.length % 4)) % 4);
    const header = Buffer.alloc(20),
        bin = Buffer.alloc(8);
    header.write('glTF');
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(28 + length + offset, 8);
    header.writeUInt32LE(length, 12);
    header.write('JSON', 16);
    bin.writeUInt32LE(offset);
    bin.write('BIN', 4);
    return {
        glb: Buffer.concat([header, json, Buffer.alloc(length - json.length, 32), bin, ...chunks]),
        warnings,
        controller,
    };
}

async function compile(input, out, license) {
    assert(input && out && license?.trim(), 'Usage: node tools/build/unity-scene.cjs input.json new-directory license');
    const { glb, warnings, controller } = convertScene(JSON.parse(fs.readFileSync(input, 'utf8')));
    assert(!fs.existsSync(out), 'Select a new output directory');
    const stage = fs.mkdtempSync(path.resolve(out) + '.pending-');
    const entry = { id: 'scene', path: 'scene.glb', pack: 'scene', license, dependencies: [] };
    fs.writeFileSync(path.join(stage, entry.path), glb);
    fs.writeFileSync(path.join(stage, 'conversion.json'), JSON.stringify({ warnings }, null, 2) + '\n');
    const assets = [entry];
    if (controller) {
        fs.writeFileSync(path.join(stage, 'controller.json'), JSON.stringify(controller, null, 2) + '\n');
        assets.push({ ...entry, id: 'controller', path: 'controller.json', dependencies: ['scene'] });
    }
    const manifest = await buildManifest({ version: 1, assets }, stage);
    writeChanged(stage, packageFiles(manifest));
    fs.renameSync(stage, out);
    console.log(JSON.stringify({ bytes: glb.length, warnings: warnings.length }));
}
if (require.main === module)
    compile(...process.argv.slice(2)).catch((e) => {
        console.error(e.message);
        process.exitCode = 1;
    });
module.exports = { convertScene };
