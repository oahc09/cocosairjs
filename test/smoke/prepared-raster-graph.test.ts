import { cclegacy } from '../../src/cocos/core';
import { Mat4 } from '../../src/cocos/core/math/mat4';
import { Node } from '../../src/cocos/scene-graph/node';
import { Format, LoadOp, SamplerInfo, SampleCount, StoreOp } from '../../src/cocos/gfx';
import {
    CullingFlags,
    ManagedResource,
    PersistentTexture,
    RasterPass,
    RasterView,
    RenderData,
    RenderGraph,
    RenderGraphValue,
    RenderQueue,
    ResourceDesc,
    ResourceGraph,
    ResourceGraphValue,
    ResourceStates,
    ResourceTraits,
    SceneData,
} from '../../src/cocos/rendering/custom/render-graph';
import {
    AttachmentType,
    ResourceDimension,
    ResourceFlags,
    ResourceResidency,
    SceneFlags,
} from '../../src/cocos/rendering/custom/types';
import { RenderQueue as ActualQueue } from '../../src/cocos/rendering/custom/web-pipeline-types';
import {
    capturePreparedGraphStamp,
    capturePreparedPacketStamp,
    collectPreparedRasterPackets,
    samePreparedStamp,
    validateSingleRasterRecipe,
} from '../../src/cocos/rendering/custom/prepared-raster-graph';

function setup() {
    // Real engine graph objects: only camera/model and GPU ownership are CPU stand-ins.
    const graph = new RenderGraph();
    const resources = new ResourceGraph();
    const desc = Object.assign(new ResourceDesc(), {
        width: 64,
        height: 64,
        format: Format.RGBA8,
        dimension: ResourceDimension.TEXTURE2D,
        mipLevels: 1,
        depthOrArraySize: 1,
        flags: ResourceFlags.COLOR_ATTACHMENT,
    });
    resources.addVertex(
        ResourceGraphValue.Managed,
        new ManagedResource(),
        'color',
        desc,
        new ResourceTraits(ResourceResidency.MANAGED),
        new ResourceStates(),
        new SamplerInfo(),
    );
    const pass = new RasterPass();
    pass.width = pass.height = 64;
    pass.rasterViews.set(
        'color',
        Object.assign(new RasterView(), { attachmentType: AttachmentType.RENDER_TARGET, loadOp: LoadOp.CLEAR }),
    );
    const root = graph.addVertex(RenderGraphValue.RasterPass, pass, 'raster', 'default', new RenderData(), true);
    const queue = graph.addVertex(
        RenderGraphValue.Queue,
        new RenderQueue(),
        'queue',
        'default',
        new RenderData(),
        true,
        root,
    );
    const model = { enabled: true, node: new Node('model'), subModels: [] };
    const scene = { models: [model] };
    const camera = { scene, node: new Node('camera'), visibility: 1, matViewProj: new Mat4() };
    const data = new SceneData(scene as never, camera as never, SceneFlags.OPAQUE | SceneFlags.MASK);
    const sid = graph.addVertex(RenderGraphValue.Scene, data, 'scene', '', new RenderData(), true, queue);
    return { graph, resources, root, queue, sid, pass, data, camera, model, desc };
}

test('validates exact complete graph recipe, rejects actual extra node and foreign scene flags', () => {
    const f = setup();
    expect(validateSingleRasterRecipe(f.graph, f.resources)).toMatchObject({
        rasterID: f.root,
        queueID: f.queue,
        sceneID: f.sid,
    });
    f.data.flags |= SceneFlags.UI;
    expect(() => validateSingleRasterRecipe(f.graph, f.resources)).toThrow('AIR_E_GRAPH_PREPARE_UNSUPPORTED');
    f.data.flags = SceneFlags.OPAQUE;
    f.data.cullingFlags = CullingFlags.LIGHT_BOUNDS;
    expect(() => validateSingleRasterRecipe(f.graph, f.resources)).toThrow('AIR_E_GRAPH_PREPARE_UNSUPPORTED');
    f.data.cullingFlags = CullingFlags.CAMERA_FRUSTUM;
    f.graph.addVertex(RenderGraphValue.RasterPass, new RasterPass(), 'extra', 'default', new RenderData(), true);
    expect(() => validateSingleRasterRecipe(f.graph, f.resources)).toThrow('AIR_E_GRAPH_PREPARE_UNSUPPORTED');
});

test.each([
    'partial-clear',
    'load',
    'unmanaged',
    'foreign-kind',
    'subpass',
    'msaa',
    'custom',
    'inactive',
    'multisample-resource',
    'wrong-resource-dimension',
    'wrong-resource-usage',
    'discard',
])('rejects unknown graph resource/operation before any packet: %s', (kind) => {
    const f = setup();
    if (kind === 'partial-clear') f.pass.viewport.width = 32;
    if (kind === 'load') f.pass.rasterViews.get('color')!.loadOp = LoadOp.LOAD;
    if (kind === 'unmanaged') f.resources.getTraits(0).residency = ResourceResidency.EXTERNAL;
    if (kind === 'foreign-kind') {
        f.resources.addVertex(
            ResourceGraphValue.PersistentTexture,
            new PersistentTexture(),
            'foreign',
            f.desc,
            new ResourceTraits(ResourceResidency.MANAGED),
            new ResourceStates(),
            new SamplerInfo(),
        );
        const view = f.pass.rasterViews.get('color')!;
        f.pass.rasterViews.delete('color');
        f.pass.rasterViews.set('foreign', view);
    }
    if (kind === 'subpass') f.pass.subpassGraph.x.push({} as never);
    if (kind === 'msaa') f.pass.count = 4;
    if (kind === 'multisample-resource') f.desc.sampleCount = SampleCount.X4;
    if (kind === 'wrong-resource-dimension') f.desc.dimension = ResourceDimension.TEXTURE3D;
    if (kind === 'wrong-resource-usage') f.desc.flags = ResourceFlags.STORAGE;
    if (kind === 'discard') f.pass.rasterViews.get('color')!.storeOp = StoreOp.DISCARD;
    if (kind === 'custom') f.graph.getData(f.queue).custom = 'external';
    if (kind === 'inactive') {
        f.graph.setValid(f.sid, false);
        // Only the opt-in terminal compiler can admit managed-only outputs;
        // this structure check does not change the original validity bit.
        expect(validateSingleRasterRecipe(f.graph, f.resources, true).sceneID).toBe(f.sid);
        expect(f.graph.getValid(f.sid)).toBe(false);
    }
    expect(() => validateSingleRasterRecipe(f.graph, f.resources)).toThrow('AIR_E_GRAPH_PREPARE_UNSUPPORTED');
});

test.each(['constants', 'target', 'camera', 'model', 'scene-membership'])(
    'graph stamp detects actual mutable graph/model input: %s',
    (kind) => {
        const f = setup();
        const uniforms = [1, 2, 3];
        f.graph.getData(f.queue).constants.set(1, uniforms);
        const before = capturePreparedGraphStamp(f.graph, f.resources);
        expect(samePreparedStamp(before, capturePreparedGraphStamp(f.graph, f.resources))).toBe(true);
        if (kind === 'constants') uniforms[1] = 5;
        if (kind === 'target') f.desc.width = 32;
        if (kind === 'camera') f.camera.node.setPosition(1, 0, 0);
        if (kind === 'model') f.model.node.setPosition(0, 1, 0);
        if (kind === 'scene-membership') f.camera.scene.models = [];
        expect(samePreparedStamp(before, capturePreparedGraphStamp(f.graph, f.resources))).toBe(false);
    },
);

function actualQueueFixture() {
    // CPU registry stand-in for the actual queue constructor's probe phase lookup.
    const original = cclegacy.rendering;
    cclegacy.rendering = { getPhaseID: () => 0, getPassID: () => 0 } as never;
    let queue: ActualQueue;
    try {
        queue = new ActualQueue();
    } finally {
        cclegacy.rendering = original;
    }
    const resources = () => ({
        layout: { bindings: [] },
        getBuffer: () => undefined,
        getSampler: () => undefined,
        getTexture: () => undefined,
    });
    const global = resources(),
        local = resources(),
        material = resources();
    const pass = {
        hash: 1,
        defines: {},
        pipelineLayout: {},
        descriptorSet: material,
        rootBufferDirty: false,
        blocksInt: [new Int32Array([1, 2])],
        rasterizerState: { cullMode: 0 },
        depthStencilState: { depthTest: true },
        blendState: { targets: [{ blend: false }] },
        primitive: 0,
        dynamicStates: 0,
    };
    const shader = { typedID: 4 };
    const nativeBuffer = { gpuBuffer: {}, stride: 12, gpuOffset: 0 };
    const ia = {
        attributesHash: 5,
        gpuInputAssembler: { gpuVertexBuffers: [nativeBuffer], attributes: [], gpuAttribs: [], samples: 1 },
    };
    const sub = { passes: [pass], shaders: [shader], inputAssembler: ia, descriptorSet: local };
    queue.opaqueQueue.instances.push({ subModel: sub, passIndex: 0 } as never);
    const framebuffer = {
        renderPass: { hash: 6 },
        gpuFramebuffer: {
            isOffscreen: true,
            gpuColorTextures: [{ gpuTexture: {}, format: Format.RGBA8, samples: 1 }],
            gpuDepthStencilTexture: null,
        },
    };
    return { queue, pass, shader, ia, local, global, material, framebuffer, nativeBuffer, sub };
}
test('enumerates actual queue refs, not a material catalogue, and rejects unsupported instancing/dynamic transmission', () => {
    const f = actualQueueFixture();
    const collect = () =>
        collectPreparedRasterPackets(f.queue, SceneFlags.OPAQUE, f.framebuffer as never, f.global as never);
    const packets = collect();
    expect(packets).toEqual([
        { pass: f.pass, shader: f.shader, ia: f.ia, local: f.local, global: f.global, framebuffer: f.framebuffer },
    ]);
    f.queue.opaqueInstancingQueue.passInstances.set(f.pass as never, 1);
    expect(collect).toThrow('AIR_E_GRAPH_PREPARE_UNSUPPORTED');
    f.queue.opaqueInstancingQueue.passInstances.clear();
    Object.assign(f.pass.defines, { USE_AIR_TRANSMISSION: true });
    expect(collect).toThrow('AIR_E_GRAPH_PREPARE_UNSUPPORTED');
});

test.each(['uniform', 'state', 'ia', 'target', 'material-replacement'])(
    'packet stamp detects actual mutable PSO/resource input: %s',
    (kind) => {
        const f = actualQueueFixture();
        const collect = () =>
            collectPreparedRasterPackets(f.queue, SceneFlags.OPAQUE, f.framebuffer as never, f.global as never);
        const before = capturePreparedPacketStamp(collect());
        expect(samePreparedStamp(before, capturePreparedPacketStamp(collect()))).toBe(true);
        if (kind === 'uniform') f.pass.blocksInt[0][0] = 99;
        if (kind === 'state') f.pass.rasterizerState.cullMode = 2;
        if (kind === 'ia') f.nativeBuffer.gpuBuffer = {};
        if (kind === 'target') f.framebuffer.gpuFramebuffer.gpuColorTextures[0].gpuTexture = {};
        if (kind === 'material-replacement') f.sub.passes[0] = { ...f.pass, hash: 2 };
        expect(samePreparedStamp(before, capturePreparedPacketStamp(collect()))).toBe(false);
    },
);
