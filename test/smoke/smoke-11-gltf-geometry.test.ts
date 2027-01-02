import { TextDecoder, TextEncoder } from 'util';
import { createAirApp, GLTFLoader, GLTFAsset, GLTFError, Mesh } from '../../src';
import { AttributeName } from '../../src/cocos/gfx';
import { createMeshoptDecoder, createDracoDecoder } from '../../src/air/assets/gltf';
import type { GLTFMeshoptDecoder, GLTFDracoDecoder, DecodedPrimitive } from '../../src/air/assets/gltf';
import { fixture, toGLB } from '../fixtures/gltf/fixture';
import type { GLTFDocument } from '../../src/air/assets/gltf/schema';
import { CCObject } from '../../src/cocos/core/data/object';

// The engine tsconfig has no @types/node; fixtures and vendored decoders are loaded through CJS.
declare const require: (id: string) => any;
declare const __dirname: string;

Object.assign(globalThis, { TextDecoder, TextEncoder });

const POSITIONS = [-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0];
const NORMALS = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1];
const UVS = [0, 0, 1, 0, 1, 1, 0, 1];
const INDICES = [0, 1, 2, 0, 2, 3];

function fixtureGLB (name: string): ArrayBuffer {
    const fs = require('fs');
    const file = fs.readFileSync(require('path').join(__dirname, '..', 'fixtures', 'gltf', 'geometry', name));
    return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
}
/** Flips one byte inside the encoded payload (which lives at the end of the single BIN chunk). */
function corruptPayload (glb: ArrayBuffer): ArrayBuffer {
    const view = new DataView(glb);
    const jsonLength = view.getUint32(12, true);
    const offset = 20 + jsonLength;
    const length = view.getUint32(offset, true);
    const bytes = new Uint8Array(glb);
    bytes[offset + 8 + Math.floor(length * 0.9)] ^= 0xff;
    return glb;
}
function closeTo (actual: ArrayLike<number> | null, expected: number[], epsilon: number): void {
    expect(actual).not.toBeNull();
    expect(actual!.length).toBe(expected.length);
    for (let i = 0; i < expected.length; ++i) {
        expect(Math.abs(actual![i] - expected[i])).toBeLessThanOrEqual(epsilon);
    }
}
/** Draco reorders vertices; comparing sorted point sets keeps the check order independent. */
function sortedPoints (values: ArrayLike<number>, width: number): number[] {
    const points: number[][] = [];
    for (let i = 0; i < values.length; i += width) {
        points.push(Array.from({ length: width }, (_, k) => values[i + k]));
    }
    points.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    const sorted: number[] = [];
    for (const point of points) { sorted.push(...point); }
    return sorted;
}
function geometryOf (asset: GLTFAsset): { positions: ArrayLike<number>; normals: ArrayLike<number>; indices: number } {
    const mesh: Mesh = asset.meshes[0] as Mesh;
    const struct = mesh.struct;
    return {
        positions: mesh.readAttribute(0, AttributeName.ATTR_POSITION)!,
        normals: mesh.readAttribute(0, AttributeName.ATTR_NORMAL)!,
        indices: struct.primitives[0].indexView!.count,
    };
}
/** Real decoders are vendored under build/gltf-decoders; they need WebAssembly at runtime. */
function realMeshopt (): GLTFMeshoptDecoder {
    const loaded = require('../../build/gltf-decoders/meshopt/meshopt_decoder.cjs');
    const module = loaded.MeshoptDecoder ?? loaded;
    if (typeof WebAssembly === 'undefined' || !module || module.supported === false) {
        throw new Error('meshopt decoder unavailable in this environment');
    }
    return createMeshoptDecoder(module);
}
/** Loads the vendored ESM encoder in Jest's CJS VM without requiring experimental VM modules. */
function realMeshoptEncoder (): any {
    const fs = require('fs'); const path = require('path');
    const file = path.resolve(__dirname, '../../build/gltf-decoders/meshopt/meshopt_encoder.js');
    const source = fs.readFileSync(file, 'utf8').replace(/export\s*\{\s*MeshoptEncoder\s*\};?\s*$/, 'module.exports = MeshoptEncoder;');
    const loaded = { exports: {} as any };
    new Function('module', 'exports', source)(loaded, loaded.exports);
    return loaded.exports;
}
function realDraco (): GLTFDracoDecoder {
    const draco3d = require('../../build/gltf-decoders/draco/draco3d.js');
    if (typeof WebAssembly === 'undefined') { throw new Error('draco decoder unavailable in this environment'); }
    return createDracoDecoder(() => draco3d.createDecoderModule({}));
}

describe('glTF geometry and compression extensions', () => {
    beforeAll(async () => {
        document.body.innerHTML = '<canvas id="GameCanvas"></canvas>';
        await createAirApp({ canvas: '#GameCanvas', renderMode: 3 });
    });
    afterEach(async () => { CCObject._deferredDestroy(); await Promise.resolve(); CCObject._deferredDestroy(); jest.restoreAllMocks(); });

    test('uncompressed baseline matches the fixture geometry', async () => {
        const asset = await new GLTFLoader().parseAsync(fixtureGLB('plain.glb'));
        const geometry = geometryOf(asset);
        closeTo(geometry.positions, POSITIONS, 0);
        closeTo(geometry.normals, NORMALS, 0);
        expect(geometry.indices).toBe(INDICES.length);
        const struct = (asset.meshes[0] as Mesh).struct;
        expect([struct.minPosition!.x, struct.minPosition!.y]).toEqual([-0.5, 0]);
        expect([struct.maxPosition!.x, struct.maxPosition!.y]).toEqual([0.5, 1]);
        asset.destroy();
    });

    test('KHR_mesh_quantization dequantizes to the same geometry and bounds', async () => {
        const asset = await new GLTFLoader().parseAsync(fixtureGLB('quantized.glb'));
        const geometry = geometryOf(asset);
        closeTo(geometry.positions, POSITIONS, 1 / 32767);
        closeTo(geometry.normals, NORMALS, 1 / 127);
        expect(geometry.indices).toBe(INDICES.length);
        const struct = (asset.meshes[0] as Mesh).struct;
        expect(struct.minPosition!.x).toBeCloseTo(-0.5, 3);
        expect(struct.maxPosition!.y).toBeCloseTo(1, 3);
        asset.destroy();
    });

    test('quantized component types are rejected when the extension is not declared', async () => {
        const quantized = new Int16Array(POSITIONS.map((v) => Math.round(v * 32767)));
        const normals = new Float32Array(NORMALS);
        const indices = new Uint16Array(INDICES);
        const bin = new Uint8Array(quantized.byteLength + normals.byteLength + indices.byteLength);
        bin.set(new Uint8Array(quantized.buffer), 0);
        bin.set(new Uint8Array(normals.buffer), quantized.byteLength);
        bin.set(new Uint8Array(indices.buffer), quantized.byteLength + normals.byteLength);
        const json = {
            asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
            buffers: [{ byteLength: bin.byteLength }],
            bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: quantized.byteLength },
                { buffer: 0, byteOffset: quantized.byteLength, byteLength: normals.byteLength },
                { buffer: 0, byteOffset: quantized.byteLength + normals.byteLength, byteLength: indices.byteLength }],
            accessors: [{ bufferView: 0, componentType: 5122, normalized: true, count: 4, type: 'VEC3' },
                { bufferView: 1, componentType: 5126, count: 4, type: 'VEC3' },
                { bufferView: 2, componentType: 5123, count: INDICES.length, type: 'SCALAR' }],
            meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2 }] }],
        } as unknown as GLTFDocument;
        await expect(new GLTFLoader().parseAsync(toGLB(json, bin.buffer))).rejects.toThrow(/invalid POSITION componentType/);
        // Declaring the extension makes the same document load.
        (json as { extensionsUsed?: string[] }).extensionsUsed = ['KHR_mesh_quantization'];
        const asset = await new GLTFLoader().parseAsync(toGLB(json, bin.buffer));
        closeTo(geometryOf(asset).positions, POSITIONS, 1 / 32767);
        asset.destroy();
        void fixture;
    });

    test('EXT_meshopt_compression decodes to the baseline geometry', async () => {
        const decoder = realMeshopt();
        const calls: string[] = [];
        const counting: GLTFMeshoptDecoder = {
            decodeGltfBufferAsync: async (count, stride, source, mode, filter) => {
                calls.push(`${mode}:${filter ?? 'NONE'}:${count}x${stride}`);
                return decoder.decodeGltfBufferAsync(count, stride, source, mode, filter);
            },
        };
        const asset = await new GLTFLoader({ meshoptDecoder: counting }).parseAsync(fixtureGLB('meshopt-ext.glb'));
        const geometry = geometryOf(asset);
        closeTo(geometry.positions, POSITIONS, 0);
        closeTo(geometry.normals, NORMALS, 0);
        expect(geometry.indices).toBe(INDICES.length);
        // Three accessors share the vertex view, yet the payload is decoded once per bufferView.
        expect(calls).toEqual(['ATTRIBUTES:NONE:4x32', 'INDICES:NONE:6x2']);
        asset.destroy();
    });

    // meshopt fallback-buffer rule: a required-compression file may reference a placeholder
    // buffer with no URI; the parent views live there and decompression provides the data.
    test('KHR_meshopt_compression decodes with a no-URI placeholder parent buffer', async () => {
        const source = fixtureGLB('meshopt-ext.glb');
        // Recover the original document to re-shard buffers into the spec placeholder layout.
        const header = new DataView(source);
        const jsonLength = header.getUint32(12, true);
        const json = JSON.parse(new TextDecoder().decode(new Uint8Array(source, 20, jsonLength)));
        const bin = new Uint8Array(source, 20 + jsonLength + 8);
        const compressed = [
            bin.slice(json.bufferViews[0].extensions.EXT_meshopt_compression.byteOffset,
                json.bufferViews[0].extensions.EXT_meshopt_compression.byteOffset + json.bufferViews[0].extensions.EXT_meshopt_compression.byteLength),
            bin.slice(json.bufferViews[1].extensions.EXT_meshopt_compression.byteOffset,
                json.bufferViews[1].extensions.EXT_meshopt_compression.byteOffset + json.bufferViews[1].extensions.EXT_meshopt_compression.byteLength),
        ];
        const payload = new Uint8Array(compressed[0].length + compressed[1].length);
        payload.set(compressed[0], 0); payload.set(compressed[1], compressed[0].length);
        json.buffers = [
            { byteLength: 140 }, // placeholder: no uri, not GLB-backed; sized for all uncompressed views
            { uri: 'payload.bin', byteLength: payload.byteLength },
        ];
        json.bufferViews[0].extensions.EXT_meshopt_compression = { ...json.bufferViews[0].extensions.EXT_meshopt_compression, buffer: 1, byteOffset: 0 };
        json.bufferViews[1].extensions.EXT_meshopt_compression = { ...json.bufferViews[1].extensions.EXT_meshopt_compression, buffer: 1, byteOffset: compressed[0].length };
        const fetchMock = jest.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => payload.buffer });
        const originalFetch = (globalThis as { fetch: unknown }).fetch;
        Object.assign(globalThis, { fetch: fetchMock });
        // GLB buffer 0 must not be read; pass JSON + an EMPTY binary chunk (placeholder has no data).
        const glb = toGLB(json, new ArrayBuffer(0));
        try {
            const asset = await new GLTFLoader({ meshoptDecoder: realMeshopt() }).parseAsync(glb, 'https://example.test/models/');
            const geometry = geometryOf(asset);
            closeTo(geometry.positions, POSITIONS, 1e-6);
            expect(geometry.indices).toBe(INDICES.length);
            expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('payload.bin'), expect.anything());
            asset.destroy();
        } finally {
            (globalThis as { fetch: unknown }).fetch = originalFetch; // later Draco tests need the real fetch for wasm
        }
    });

    test('KHR_meshopt_compression decodes to the baseline geometry', async () => {
        const decoder = realMeshopt();
        const asset = await new GLTFLoader({ meshoptDecoder: decoder }).parseAsync(fixtureGLB('meshopt-khr.glb'));
        closeTo(geometryOf(asset).positions, POSITIONS, 0);
        expect(geometryOf(asset).indices).toBe(INDICES.length);
        asset.destroy();
    });

    test('optional meshopt falls back to uncompressed data when no decoder is configured', async () => {
        const loader = new GLTFLoader();
        const warnings: string[] = [];
        const spy = jest.spyOn(console, 'warn').mockImplementation((message: unknown) => { warnings.push(String(message)); });
        const asset = await loader.parseAsync(fixtureGLB('meshopt-ext.glb'));
        closeTo(geometryOf(asset).positions, POSITIONS, 0);
        expect(warnings.some((message) => /decoder missing, falling back/.test(message))).toBe(true);
        spy.mockRestore();
        asset.destroy();
    });

    test('required meshopt without a decoder fails with GLTF_DECODER_MISSING', async () => {
        await expect(new GLTFLoader().parseAsync(fixtureGLB('meshopt-required.glb'))).rejects.toMatchObject({
            code: 'GLTF_DECODER_MISSING', extension: 'EXT_meshopt_compression',
        });
    });

    test('invalid meshopt mode/filter and corrupt payloads fail with stable codes', async () => {
        const bin = new Uint8Array(8);
        const json = {
            asset: { version: '2.0' }, extensionsUsed: ['EXT_meshopt_compression'], scene: 0, scenes: [{ nodes: [0] }],
            nodes: [{ mesh: 0 }], buffers: [{ byteLength: bin.byteLength }],
            bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 4, extensions: { EXT_meshopt_compression:
                { buffer: 0, byteOffset: 4, byteLength: 4, byteStride: 4, count: 1, mode: 'WRONG' } } }],
            accessors: [{ bufferView: 0, componentType: 5126, count: 1, type: 'SCALAR' }],
            meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        } as unknown as GLTFDocument;
        await expect(new GLTFLoader({ meshoptDecoder: realMeshopt() }).parseAsync(toGLB(json, bin.buffer)))
            .rejects.toMatchObject({ code: 'GLTF_EXTENSION_INVALID', extension: 'EXT_meshopt_compression' });
        const definition = json.bufferViews![0].extensions!.EXT_meshopt_compression as { mode: string };
        definition.mode = 'ATTRIBUTES';
        const failing: GLTFMeshoptDecoder = { decodeGltfBufferAsync: async () => { throw new Error('bitstream corrupt'); } };
        await expect(new GLTFLoader({ meshoptDecoder: failing }).parseAsync(toGLB(json, bin.buffer)))
            .rejects.toMatchObject({ code: 'GLTF_DECODE_FAILED' });
        // A decoder returning an unexpected size must fail instead of over-allocating.
        const oversized: GLTFMeshoptDecoder = { decodeGltfBufferAsync: async () => new Uint8Array(4 * 1024 * 1024) };
        await expect(new GLTFLoader({ meshoptDecoder: oversized }).parseAsync(toGLB(json, bin.buffer)))
            .rejects.toMatchObject({ code: 'GLTF_DECODE_FAILED' });
        // A decoder returning fewer bytes than declared must fail instead of reading past the end.
        const truncated: GLTFMeshoptDecoder = { decodeGltfBufferAsync: async () => new Uint8Array(2) };
        await expect(new GLTFLoader({ meshoptDecoder: truncated }).parseAsync(toGLB(json, bin.buffer)))
            .rejects.toMatchObject({ code: 'GLTF_DECODE_FAILED' });
        // A damaged Draco bitstream is rejected by the decoder status instead of crashing.
        await expect(new GLTFLoader({ dracoDecoder: realDraco() }).parseAsync(corruptPayload(fixtureGLB('draco.glb'))))
            .rejects.toBeInstanceOf(GLTFError);
        // Note: meshopt payloads carry no checksum, so bit flips yield wrong data rather than an
        // error. The guarantees under test are bounded allocation and wrapped decoder failures.
    });

    test('KHR_draco_mesh_compression decodes attributes and indices', async () => {
        const decoder = realDraco();
        const asset = await new GLTFLoader({ dracoDecoder: decoder }).parseAsync(fixtureGLB('draco.glb'));
        const geometry = geometryOf(asset);
        expect(geometry.indices).toBe(INDICES.length);
        // Draco reorders vertices, so compare the decoded point set and bounds, not the order.
        closeTo(sortedPoints(geometry.positions, 3), sortedPoints(POSITIONS, 3), 1e-3);
        closeTo(sortedPoints(geometry.normals, 3), sortedPoints(NORMALS, 3), 1e-2);
        const struct = (asset.meshes[0] as Mesh).struct;
        expect(struct.minPosition!.x).toBeCloseTo(-0.5, 2);
        expect(struct.maxPosition!.y).toBeCloseTo(1, 2);
        asset.destroy();
    });

    test('a rejected Draco initialization is retryable through the same loader', async () => {
        const draco = require('../../build/gltf-decoders/draco/draco3d.js');
        const factory = jest.fn().mockRejectedValueOnce(new Error('not ready'))
            .mockImplementation(() => draco.createDecoderModule({}));
        const decoder = createDracoDecoder(factory);
        const loader = new GLTFLoader({ dracoDecoder: decoder });
        try {
            await expect(loader.parseAsync(fixtureGLB('draco.glb'))).rejects.toThrow(/not ready/);
            const assets = await Promise.all([0, 1].map(() => loader.parseAsync(fixtureGLB('draco.glb'))));
            expect(factory).toHaveBeenCalledTimes(2);
            for (const asset of assets) {
                closeTo(sortedPoints(geometryOf(asset).positions, 3), sortedPoints(POSITIONS, 3), 1e-3);
                asset.destroy();
            }
        } finally { await decoder.dispose?.(); }
    });

    test('disposing a pending Draco generation cannot publish into its replacement', async () => {
        const draco = require('../../build/gltf-decoders/draco/draco3d.js');
        const module = await draco.createDecoderModule({});
        let started!: () => void;
        const entered = new Promise<void>((yes) => { started = yes; });
        let finish!: (value: typeof module) => void;
        const delayed = new Promise<typeof module>((yes) => { finish = yes; });
        const factory = jest.fn().mockImplementationOnce(() => { started(); return delayed; })
            .mockResolvedValue(module);
        const decoder = createDracoDecoder(factory);
        const loader = new GLTFLoader({ dracoDecoder: decoder });
        const stale = loader.parseAsync(fixtureGLB('draco.glb')).then(
            (asset) => { asset.destroy(); return 'stale publication'; }, (error: Error) => error.message,
        );
        await entered;
        await decoder.dispose?.();
        try {
            // The replacement can draw from its native decoder while the old provider has not settled.
            const fresh = await loader.parseAsync(fixtureGLB('draco.glb'));
            expect(geometryOf(fresh).indices).toBe(6);
            fresh.destroy();
            // This promise race uses event-loop ordering rather than an elapsed-time limit.
            expect(await Promise.race([stale, Promise.resolve('still pending')])).toMatch(/disposed/i);
            finish(module);
            expect(await stale).toMatch(/disposed/i);
            const next = await loader.parseAsync(fixtureGLB('draco.glb'));
            expect(geometryOf(next).indices).toBe(6);
            expect(factory).toHaveBeenCalledTimes(2);
            next.destroy();
        } finally { finish(module); await decoder.dispose?.(); }
    });

    test('Draco decoding is deduplicated and validated against the accessors', async () => {
        let calls = 0;
        const stub: GLTFDracoDecoder = {
            decodePrimitive: async (): Promise<DecodedPrimitive> => {
                ++calls;
                return { attributes: { POSITION: new Float32Array(POSITIONS), NORMAL: new Float32Array(NORMALS) },
                    indices: new Uint16Array(INDICES) };
            },
        };
        const asset = await new GLTFLoader({ dracoDecoder: stub }).parseAsync(fixtureGLB('draco.glb'));
        expect(calls).toBe(1);
        closeTo(geometryOf(asset).positions, POSITIONS, 0);
        asset.destroy();
        // Decoded counts must match the declared accessors.
        const mismatched: GLTFDracoDecoder = {
            decodePrimitive: async (): Promise<DecodedPrimitive> => ({ attributes: { POSITION: new Float32Array(6) } }),
        };
        await expect(new GLTFLoader({ dracoDecoder: mismatched }).parseAsync(fixtureGLB('draco.glb')))
            .rejects.toMatchObject({ code: 'GLTF_DECODE_FAILED' });
        const empty: GLTFDracoDecoder = { decodePrimitive: async (): Promise<DecodedPrimitive> => ({ attributes: {} }) };
        await expect(new GLTFLoader({ dracoDecoder: empty }).parseAsync(fixtureGLB('draco.glb')))
            .rejects.toThrow(/POSITION/);
    });

    test('meshopt combo keeps two primitives, 32-bit indices, skin and morph intact', async () => {
        const decoder = realMeshopt();
        const asset = await new GLTFLoader({ meshoptDecoder: decoder }).parseAsync(fixtureGLB('meshopt-combo.glb'));
        const mesh = asset.meshes[0] as Mesh;
        const struct = mesh.struct;
        // Two primitives with two materials: each keeps its own vertex bundle and index range.
        expect(struct.primitives.length).toBe(2);
        expect(struct.vertexBundles.length).toBe(2);
        expect(struct.primitives.map((p) => p.vertexBundelIndices[0])).toEqual([0, 1]);
        // 32-bit index accessors (componentType 5125) are read without truncation.
        expect(Array.from(mesh.readIndices(0)!)).toEqual([0, 1, 2, 0, 2, 3]);
        expect(Array.from(mesh.readIndices(1)!)).toEqual([0, 2, 3, 0, 3, 1]);
        closeTo(mesh.readAttribute(0, AttributeName.ATTR_POSITION)!, POSITIONS, 0);
        closeTo(mesh.readAttribute(1, AttributeName.ATTR_POSITION)!, POSITIONS, 0);
        const joints = mesh.readAttribute(0, AttributeName.ATTR_JOINTS)!;
        const weights = mesh.readAttribute(0, AttributeName.ATTR_WEIGHTS)!;
        closeTo(joints, [0, 1, 0, 0, 0, 1, 0, 0, 1, 2, 0, 0, 1, 2, 0, 0], 0);
        // Skin weights are renormalized by the loader; the fixture already sums to one.
        closeTo(weights, [0.6, 0.4, 0, 0, 0.7, 0.3, 0, 0, 0.5, 0.5, 0, 0, 0.8, 0.2, 0, 0], 1e-6);
        // Compressed vertices still carry one morph target per sub mesh.
        expect(struct.morph).toBeTruthy();
        expect(struct.morph!.subMeshMorphs.length).toBe(2);
        for (const sub of struct.morph!.subMeshMorphs) { expect(sub!.targets.length).toBe(1); }
        // The skin survives compression: three joints and an instantiated skinned node.
        expect(asset.skeletons.length).toBe(1);
        expect(asset.skeletons[0].joints.length).toBe(3);
        const instance = asset.instantiate();
        // Joint paths are relative to the skinning root and must resolve against the real hierarchy.
        for (const path of asset.skeletons[0].joints) { expect(instance.root.getChildByPath(path)).toBeTruthy(); }
        instance.dispose();
        asset.destroy();
    });

    test('Draco combo keeps two primitives with skin channels and core morph accessors', async () => {
        const loader = new GLTFLoader({ dracoDecoder: realDraco() });
        const asset = await loader.parseAsync(fixtureGLB('draco-combo.glb'));
        const mesh = asset.meshes[0] as Mesh;
        const struct = mesh.struct;
        expect(struct.primitives.length).toBe(2);
        expect(Array.from(mesh.readIndices(0)!).length).toBe(6);
        expect(Array.from(mesh.readIndices(1)!).length).toBe(6);
        // Draco reorders vertices, so the skin channels are compared as sorted tuples.
        closeTo(sortedPoints(mesh.readAttribute(0, AttributeName.ATTR_POSITION)!, 3), sortedPoints(POSITIONS, 3), 1e-3);
        closeTo(sortedPoints(mesh.readAttribute(0, AttributeName.ATTR_JOINTS)!, 4),
            sortedPoints([0, 1, 0, 0, 0, 1, 0, 0, 1, 2, 0, 0, 1, 2, 0, 0], 4), 0);
        closeTo(sortedPoints(mesh.readAttribute(0, AttributeName.ATTR_WEIGHTS)!, 4),
            sortedPoints([0.6, 0.4, 0, 0, 0.7, 0.3, 0, 0, 0.5, 0.5, 0, 0, 0.8, 0.2, 0, 0], 4), 1e-6);
        // KHR_draco_mesh_compression spec: morph target accessors are core glTF data, NOT part of
        // the Draco payload; they must be read, not dropped. (Vertex-order correspondence between
        // the reordered Draco output and separately-stored morph arrays is a documented caveat.)
        expect(struct.morph).toBeDefined();
        expect(struct.morph!.subMeshMorphs[0]!.targets.length).toBe(1);
        // The morph POSITION accessor is read as a core channel (4 source vertices, expanded to the
        // split-vertex layout like the base attributes); the point is it is present, not dropped.
        const displacement = struct.morph!.subMeshMorphs[0]!.targets[0].displacements[0];
        expect(displacement.count).toBeGreaterThan(0);
        expect(displacement.count % 3).toBe(0); // multiple of the 4-vertex source after 1x-per-triangle split
        asset.destroy();
    });

    test('decoders stay idle for documents that use no compression extension', async () => {
        let meshoptCalls = 0;
        let dracoCalls = 0;
        const meshopt = realMeshopt();
        const loader = new GLTFLoader({
            meshoptDecoder: { decodeGltfBufferAsync: async (...args: Parameters<GLTFMeshoptDecoder['decodeGltfBufferAsync']>) => {
                ++meshoptCalls; return meshopt.decodeGltfBufferAsync(...args);
            } },
            dracoDecoder: { decodePrimitive: async () => { ++dracoCalls; return { attributes: {} }; } },
        });
        for (const name of ['plain.glb', 'quantized.glb']) {
            const asset = await loader.parseAsync(fixtureGLB(name));
            asset.destroy();
        }
        expect(meshoptCalls).toBe(0);
        expect(dracoCalls).toBe(0);
    });

    test('capability report reflects configured decoders', () => {
        const statuses: Record<string, string> = {};
        for (const entry of new GLTFLoader({ meshoptDecoder: realMeshopt(), dracoDecoder: realDraco() }).getExtensionSupport()) {
            statuses[entry.name] = entry.status;
        }
        expect(statuses.KHR_mesh_quantization).toBe('supported');
        expect(statuses.KHR_draco_mesh_compression).toBe('supported');
        expect(statuses.EXT_meshopt_compression).toBe('supported');
        expect(statuses.KHR_meshopt_compression).toBe('supported');
        // webp/avif handlers are registered since T3 (device-dependent status is
        // probe-async); the matrix keeps basisu unimplemented until the KTX2 phase.
        // basisu is a registered handler since T3: without a provider it reports the
        // machine-readable 'decoder-required' state instead of 'unsupported'.
        expect(statuses).toMatchObject({ KHR_texture_basisu: 'decoder-required' });
    });

    // ---- Review round 2 regression: spec semantics the original suite did not cover ----

    test('quantized morph accessors (signed SHORT) load under KHR_mesh_quantization', async () => {
        // Morph POSITION may be signed BYTE/SHORT (normalized or not); before the fix the mesh
        // builder demanded FLOAT and rejected legal quantized morphs at build time.
        const positions = new Float32Array(POSITIONS);
        const normals = new Float32Array(NORMALS);
        const indices = new Uint16Array(INDICES);
        const morph = new Int16Array([0, 2000, 0, 0, -2000, 0, 0, 0, 0, 0, 1000, 0]); // unnormalized SHORT, 4 verts
        const bin = new Uint8Array(positions.byteLength + normals.byteLength + indices.byteLength + morph.byteLength);
        bin.set(new Uint8Array(positions.buffer), 0);
        bin.set(new Uint8Array(normals.buffer), positions.byteLength);
        bin.set(new Uint8Array(indices.buffer), positions.byteLength + normals.byteLength);
        bin.set(new Uint8Array(morph.buffer), positions.byteLength + normals.byteLength + indices.byteLength);
        const json = {
            asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
            extensionsUsed: ['KHR_mesh_quantization'], extensionsRequired: ['KHR_mesh_quantization'],
            buffers: [{ byteLength: bin.byteLength }],
            bufferViews: [
                { buffer: 0, byteOffset: 0, byteLength: positions.byteLength },
                { buffer: 0, byteOffset: positions.byteLength, byteLength: normals.byteLength },
                { buffer: 0, byteOffset: positions.byteLength + normals.byteLength, byteLength: indices.byteLength },
                { buffer: 0, byteOffset: positions.byteLength + normals.byteLength + indices.byteLength, byteLength: morph.byteLength },
            ],
            accessors: [
                { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3' },
                { bufferView: 1, componentType: 5126, count: 4, type: 'VEC3' },
                { bufferView: 2, componentType: 5123, count: 6, type: 'SCALAR' },
                { bufferView: 3, componentType: 5122, count: 4, type: 'VEC3' },
            ],
            meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, targets: [{ POSITION: 3 }] }] }],
        };
        const asset = await new GLTFLoader().parseAsync(toGLB(json, bin.buffer));
        const struct = (asset.meshes[0] as Mesh).struct;
        expect(struct.morph).toBeDefined();
        const displacement = struct.morph!.subMeshMorphs[0]!.targets[0]!.displacements[0];
        // displacement.count is in float components: 4 vertices x VEC3 = 12, matching POSITION.
        const positionFloats = (asset.meshes[0] as Mesh).readAttribute(0, AttributeName.ATTR_POSITION)!.length;
        expect(displacement.count).toBe(positionFloats);
        asset.destroy();
    });

    test('meshopt KHR COLOR filter decodes a real encoder payload', async () => {
        const encoder = realMeshoptEncoder();
        await encoder.ready;

        const count = 3;
        const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
        const colors = new Float32Array([1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1]);
        const filtered = encoder.encodeFilterColor(colors, count, 4, 8) as Uint8Array;
        const compressed = encoder.encodeGltfBuffer(filtered, count, 4, 'ATTRIBUTES') as Uint8Array;
        const positionBytes = new Uint8Array(positions.buffer);
        const bin = new Uint8Array(positionBytes.byteLength + compressed.byteLength);
        bin.set(positionBytes); bin.set(compressed, positionBytes.byteLength);
        const json = {
            asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
            extensionsUsed: ['KHR_meshopt_compression'], extensionsRequired: ['KHR_meshopt_compression'],
            buffers: [{ byteLength: bin.byteLength }, { byteLength: count * 4 }],
            bufferViews: [
                { buffer: 0, byteOffset: 0, byteLength: positionBytes.byteLength },
                { buffer: 1, byteOffset: 0, byteLength: count * 4, byteStride: 4,
                    extensions: { KHR_meshopt_compression: { buffer: 0, byteOffset: positionBytes.byteLength,
                        byteLength: compressed.byteLength, byteStride: 4, count, mode: 'ATTRIBUTES', filter: 'COLOR' } } },
            ],
            accessors: [
                { bufferView: 0, componentType: 5126, count, type: 'VEC3' },
                { bufferView: 1, componentType: 5121, normalized: true, count, type: 'VEC4' },
            ],
            meshes: [{ primitives: [{ attributes: { POSITION: 0, COLOR_0: 1 } }] }],
        };
        const asset = await new GLTFLoader({ meshoptDecoder: realMeshopt() }).parseAsync(toGLB(json, bin.buffer));
        const decoded = (asset.meshes[0] as Mesh).readAttribute(0, AttributeName.ATTR_COLOR)!;
        expect(decoded.length).toBe(count * 4);
        expect(decoded[0]).toBeGreaterThan(0.98); expect(decoded[1]).toBeLessThan(0.02);
        expect(decoded[5]).toBeGreaterThan(0.98); expect(decoded[10]).toBeGreaterThan(0.98);
        asset.destroy();
    });

    test('meshopt KHR accepts stride 256 with NONE and rejects invalid COLOR stride 256', async () => {
        const encoder = realMeshoptEncoder();
        await encoder.ready;
        const count = 3; const stride = 256;
        const raw = new Uint8Array(count * stride);
        const view = new DataView(raw.buffer);
        [[0, 0, 0], [1, 0, 0], [0, 1, 0]].forEach((p, i) => p.forEach((v, c) => view.setFloat32(i * stride + c * 4, v, true)));
        const compressed = encoder.encodeGltfBuffer(raw, count, stride, 'ATTRIBUTES') as Uint8Array;
        const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
        const positionBytes = new Uint8Array(positions.buffer);
        const positionOffset = Math.ceil(compressed.byteLength / 4) * 4;
        const bin = new Uint8Array(positionOffset + positionBytes.byteLength);
        bin.set(compressed); bin.set(positionBytes, positionOffset);
        const make = (filter: string) => ({
            asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
            extensionsUsed: ['KHR_meshopt_compression'], extensionsRequired: ['KHR_meshopt_compression'],
            buffers: [{ byteLength: bin.byteLength }, { byteLength: raw.byteLength }],
            bufferViews: [{ buffer: 1, byteOffset: 0, byteLength: raw.byteLength,
                extensions: { KHR_meshopt_compression: { buffer: 0, byteOffset: 0, byteLength: compressed.byteLength,
                    byteStride: stride, count, mode: 'ATTRIBUTES', filter } } },
                { buffer: 0, byteOffset: positionOffset, byteLength: positionBytes.byteLength }],
            accessors: [{ bufferView: 1, componentType: 5126, count, type: 'VEC3' }],
            meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        });
        const decoder = realMeshopt(); let decodedStride256: Uint8Array | undefined;
        const recordingDecoder: GLTFMeshoptDecoder = {
            async decodeGltfBufferAsync (...args) {
                const result = await decoder.decodeGltfBufferAsync(...args);
                decodedStride256 = result instanceof Uint8Array ? result : new Uint8Array(result);
                return result;
            },
        };
        const asset = await new GLTFLoader({ meshoptDecoder: recordingDecoder }).parseAsync(toGLB(make('NONE'), bin.buffer));
        closeTo((asset.meshes[0] as Mesh).readAttribute(0, AttributeName.ATTR_POSITION), [0, 0, 0, 1, 0, 0, 0, 1, 0], 0);
        expect(decodedStride256).toBeDefined();
        expect(Array.from(decodedStride256!)).toEqual(Array.from(raw));
        asset.destroy();
        await expect(new GLTFLoader({ meshoptDecoder: realMeshopt() })
            .parseAsync(toGLB(make('COLOR'), bin.buffer))).rejects.toMatchObject({ code: 'GLTF_EXTENSION_INVALID' });
    });

    test('Draco-decoded COLOR_0 may be VEC3 (width comes from the accessor, not the semantic)', async () => {
        const draco3d = require('../../build/gltf-decoders/draco/draco3d.js');
        const module = await draco3d.createEncoderModule({});
        const encoder = new module.Encoder();
        const builder = new module.MeshBuilder();
        const mesh = new module.Mesh();
        const count = 3;
        builder.AddFacesToMesh(mesh, 1, new Uint32Array([0, 1, 2]));
        const posId = builder.AddFloatAttributeToMesh(mesh, module.POSITION, count, 3,
            new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]));
        const colorId = builder.AddFloatAttributeToMesh(mesh, module.GENERIC, count, 3,
            new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1])); // VEC3 vertex color
        encoder.SetSpeedOptions(5, 5);
        encoder.SetAttributeQuantization(module.POSITION, 14);
        encoder.SetAttributeQuantization(module.GENERIC, 12);
        encoder.SetEncodingMethod(module.MESH_EDGEBREAKER_ENCODING);
        const encoded = new module.DracoInt8Array();
        const length = encoder.EncodeMeshToDracoBuffer(mesh, encoded);
        expect(length).toBeGreaterThan(0);
        module.destroy(encoder); module.destroy(builder); module.destroy(mesh);
        const payload = new Uint8Array(length);
        for (let i = 0; i < length; ++i) { payload[i] = encoded.GetValue(i) & 0xff; }

        const json = {
            asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
            extensionsUsed: ['KHR_draco_mesh_compression'], extensionsRequired: ['KHR_draco_mesh_compression'],
            buffers: [{ byteLength: payload.byteLength }],
            bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: payload.byteLength }],
            accessors: [
                { componentType: 5126, count, type: 'VEC3' },
                { componentType: 5126, count, type: 'VEC3' }, // VEC3 color: legal, previously rejected
            ],
            meshes: [{ primitives: [{ attributes: { POSITION: 0, COLOR_0: 1 },
                extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: posId, COLOR_0: colorId } } } }] }],
        };
        const asset = await new GLTFLoader({ dracoDecoder: createDracoDecoder(() => draco3d.createDecoderModule({})) })
            .parseAsync(toGLB(json, payload.buffer));
        const colors = (asset.meshes[0] as Mesh).readAttribute(0, AttributeName.ATTR_COLOR)!;
        expect(colors.length).toBe(count * 4); // expanded to vec4 with alpha
        expect(colors[3]).toBe(1);
        asset.destroy();
    });
});
