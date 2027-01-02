import { createAirApp, Material, MeshRenderer, Node, Scene, Color, Texture2D, Vec4, director } from '../../src';
import { BlendFactor, CullMode, ComparisonFunc, Format, LoadOp, Rect } from '../../src/cocos/gfx';
import { PipelineStateManager } from '../../src/cocos/rendering/pipeline-state-manager';
import { WebGLConstants as GL } from '../../src/cocos/gfx/gl-constants';
import { WebGL2StateCache } from '../../src/cocos/gfx/webgl2/webgl2-state-cache';
import { WebGL2CmdFuncBeginRenderPass } from '../../src/cocos/gfx/webgl2/webgl2-commands';
import { AirTransmissionCapture } from '../../src/air/rendering/transmission-capture';
import { MaterialInstance } from '../../src/cocos/render-scene/core/material-instance';
import { gltfPhysicalEffect } from '../../src/air/assets/gltf/material/physical-effect';

// EmptyDevice / recorded WebGL calls prove CPU state selection only, never pixels.
describe('upstream cache categories and state isolation (CPU)', () => {
    beforeAll(async () => {
        await createAirApp({ canvas: '#GameCanvas', renderMode: 3 });
    });
    afterEach(() => {
        (PipelineStateManager as any)._PSOHashMap.clear();
    });
    function materials() {
        const template = new Material();
        template.initialize({ effectName: 'builtin-unlit', defines: { USE_TEXTURE: false } });
        const nodes = [new Node('a'), new Node('b')];
        const instances = nodes.map((node) => {
            const renderer = node.addComponent(MeshRenderer);
            renderer.setSharedMaterial(template, 0);
            return renderer.getMaterialInstance(0)!;
        });
        return { template, nodes, a: instances[0], b: instances[1] };
    }
    test('uniform mutation preserves the shader/PSO key and does not pollute template or sibling', () => {
        const { template, nodes, a, b } = materials();
        const before = {
            hash: a.passes[0].hash,
            pass: a.passes[0],
            template: template.getProperty('mainColor'),
            sibling: b.getProperty('mainColor'),
        };
        const tint = new Color(30, 100, 200, 128);
        a.setProperty('mainColor', tint);
        expect(a.passes[0].hash).toBe(before.hash);
        expect(a.passes[0]).toBe(before.pass);
        expect(a.getProperty('mainColor')).toEqual(tint);
        expect(template.getProperty('mainColor')).toEqual(before.template);
        expect(b.getProperty('mainColor')).toEqual(before.sibling);
        for (const node of nodes) node.destroy();
        template.destroy();
    });
    test.each([false, true])(
        'blend/depth/cull keys differ independently of first construction order (%s)',
        (reverse) => {
            const { template, nodes, a, b } = materials();
            const original = a.passes[0].hash;
            a.overridePipelineStates({
                blendState: {
                    targets: [
                        { blend: true, blendSrc: BlendFactor.SRC_ALPHA, blendDst: BlendFactor.ONE_MINUS_SRC_ALPHA },
                    ],
                },
            });
            const blended = a.passes[0].hash;
            expect(blended).not.toBe(original);
            expect(b.passes[0].hash).toBe(original);
            a.overridePipelineStates({
                depthStencilState: { depthWrite: false, depthFunc: ComparisonFunc.LESS_EQUAL },
            });
            const depth = a.passes[0].hash;
            expect(depth).not.toBe(blended);
            a.overridePipelineStates({ rasterizerState: { cullMode: CullMode.NONE } });
            expect(a.passes[0].hash).not.toBe(depth);
            expect(template.passes[0].hash).toBe(original);
            const device = { createPipelineState: jest.fn((info) => ({ info })) } as any;
            const shader = { typedID: 1234 } as any,
                renderPass = { hash: 5678 } as any;
            const ia = { attributesHash: 9012, attributes: [] } as any;
            const get = (material: Material) =>
                PipelineStateManager.getOrCreatePipelineState(device, material.passes[0], shader, renderPass, ia);
            const ordered = reverse ? [b, a] : [a, b];
            const first = get(ordered[0]),
                second = get(ordered[1]);
            expect(first).not.toBe(second);
            expect(get(ordered[0])).toBe(first);
            expect(get(ordered[1])).toBe(second);
            a.setProperty('mainColor', new Color(255, 0, 0, 64));
            expect(get(a)).toBe(reverse ? second : first);
            expect(device.createPipelineState).toHaveBeenCalledTimes(2);
            for (const node of nodes) node.destroy();
            template.destroy();
        },
    );
    test('macro selection changes the variant key while texture binding alone does not', () => {
        const { template, nodes, a, b } = materials();
        const original = a.passes[0].hash;
        a.recompileShaders({ USE_TEXTURE: true });
        expect(a.passes[0].hash).not.toBe(original);
        expect(b.passes[0].hash).toBe(original);
        const textured = a.passes[0].hash;
        const t1 = new Texture2D(),
            t2 = new Texture2D();
        t1.reset({ width: 2, height: 2 });
        t2.reset({ width: 2, height: 2 });
        a.setProperty('mainTexture', t1);
        a.setProperty('mainTexture', t2);
        expect(a.passes[0].hash).toBe(textured);
        expect(a.getProperty('mainTexture')).toBe(t2);
        expect(b.getProperty('mainTexture')).not.toBe(t2);
        for (const node of nodes) node.destroy();
        template.destroy();
        t1.destroy();
        t2.destroy();
    });
    test('equal-size/equal-format A → B → A binds distinct FBOs and clears, restores write masks', () => {
        const calls: Record<string, jest.Mock> = {};
        const gl = new Proxy(GL, {
            get: (target, key: string) => target[key] ?? calls[key] ?? (calls[key] = jest.fn()),
        }) as any;
        const cache = new WebGL2StateCache();
        cache.initialize(8, 8, 16);
        cache.dss.depthWrite = false;
        const device = { gl, getStateCache: () => cache } as any;
        const pass = {
            colorAttachments: [{ format: Format.RGBA8, loadOp: LoadOp.CLEAR }],
            depthStencilAttachment: {
                format: Format.DEPTH_STENCIL,
                depthLoadOp: LoadOp.CLEAR,
                stencilLoadOp: LoadOp.LOAD,
            },
        } as any;
        const a = { glFramebuffer: { name: 'a' }, gpuColorViews: [], gpuDepthStencilView: null } as any;
        const b = { glFramebuffer: { name: 'b' }, gpuColorViews: [], gpuDepthStencilView: null } as any;
        const colors = [
            { x: 1, y: 0, z: 0, w: 1 },
            { x: 0, y: 0, z: 1, w: 1 },
        ];
        for (const [target, color, depth] of [
            [a, colors[0], 1],
            [b, colors[1], 0.25],
            [a, colors[0], 1],
        ] as const)
            WebGL2CmdFuncBeginRenderPass(device, pass, target, new Rect(0, 0, 64, 32), [color] as any, depth, 0);
        expect(gl.bindFramebuffer.mock.calls).toEqual([
            [GL.DRAW_FRAMEBUFFER, a.glFramebuffer],
            [GL.DRAW_FRAMEBUFFER, b.glFramebuffer],
            [GL.DRAW_FRAMEBUFFER, a.glFramebuffer],
        ]);
        expect(gl.clearColor.mock.calls).toEqual([
            [1, 0, 0, 1],
            [0, 0, 1, 1],
            [1, 0, 0, 1],
        ]);
        expect(gl.clearDepth.mock.calls).toEqual([[1], [0.25], [1]]);
        expect(gl.depthMask.mock.calls).toEqual([[true], [false], [true], [false], [true], [false]]);
        expect(cache.dss.depthWrite).toBe(false);
        expect(gl.viewport).toHaveBeenCalledTimes(1); // Same size is legal; FBO identity must still change.
        WebGL2CmdFuncBeginRenderPass(device, pass, a, new Rect(2, 3, 128, 64), [colors[0]] as any, 1, 0);
        expect(gl.viewport).toHaveBeenLastCalledWith(2, 3, 128, 64);
        expect(gl.scissor).toHaveBeenLastCalledWith(2, 3, 128, 64);
    });
    test('per-main-camera guard survives rejection, disable/re-enable and disposal for 30 cycles', () => {
        const scene = new Scene('capture ownership');
        const na = new Node('capture a'),
            nb = new Node('capture b');
        scene.addChild(na);
        scene.addChild(nb);
        const a = na.addComponent(AirTransmissionCapture),
            b = nb.addComponent(AirTransmissionCapture);
        // Construct only the camera identity, with no native render camera (so
        // no allocations). Active component state is explicit in this CPU mock.
        const main = { node: na, camera: null };
        const second = { node: nb, camera: null };
        const aActive = jest.spyOn(a, 'enabledInHierarchy', 'get').mockReturnValue(true);
        const bActive = jest.spyOn(b, 'enabledInHierarchy', 'get').mockReturnValue(true);
        (a as any)._main = (b as any)._main = main;
        try {
            for (let cycle = 0; cycle < 30; ++cycle) {
                a.onEnable();
                expect(() => b.onEnable()).toThrow(/only one capture per main camera/);
                expect(() => a.onEnable()).not.toThrow();
                a.onDisable();
                b.onEnable();
                expect(() => a.onEnable()).toThrow(/only one capture per main camera/);
                b.onDisable();
            }
            (b as any)._main = second;
            a.onEnable();
            expect(() => b.onEnable()).not.toThrow();
            a.onDisable();
            b.onDisable();
        } finally {
            aActive.mockRestore();
            bActive.mockRestore();
            a.onDestroy();
            b.onDestroy();
            scene.destroy();
        }
        // No main camera/GL capture was created; this is ownership logic, not rendering evidence.
    });

    test('transmission commits render target size before deriving this frame’s sampling step', () => {
        const node = new Node('capture');
        const capture = node.addComponent(AirTransmissionCapture);
        const size = { width: 1312, height: 816 };
        const texture = { resize: jest.fn() };
        const state = capture as any;
        // Model a living main camera on the capture's scene. An invalid or
        // detached camera now correctly retires its target before processing.
        const rect = new Rect(0, 0, 1, 1);
        state._main = { isValid: true, camera: { window: size }, node, visibility: 0, priority: 1, rect };
        state._off = { camera: {}, priority: 0, rect };
        state._rt = texture;
        state._w = 1280;
        state._h = 800;
        let observedValidCheck = 0;
        const renderer = {
            get isValid() {
                ++observedValidCheck;
                expect(texture.resize).toHaveBeenCalledWith(1312, 816);
                expect([state._w, state._h]).toEqual([1312, 816]);
                return false;
            },
        };
        state._bound = [renderer];
        try {
            capture.lateUpdate();
            expect(texture.resize).toHaveBeenCalledTimes(1);
            expect(observedValidCheck).toBeGreaterThan(0);
            capture.lateUpdate();
            expect(texture.resize).toHaveBeenCalledTimes(1);
        } finally {
            state._main = state._off = state._rt = null;
            node.destroy();
        }
    });

    test('capturing an actual material must not turn temporary capture values into author-owned clone values', () => {
        const scene = new Scene('material-copy-runtime-capture');
        const mainNode = new Node('main');
        const captureNode = new Node('capture');
        const modelNode = new Node('model');
        scene.addChild(mainNode);
        scene.addChild(captureNode);
        scene.addChild(modelNode);
        const renderer = modelNode.addComponent(MeshRenderer);
        const enabled = jest.spyOn(renderer, 'enabledInHierarchy', 'get').mockReturnValue(true);
        const capture = captureNode.addComponent(AirTransmissionCapture);
        const texture = (width: number) => {
            const result = new Texture2D();
            result.reset({ width, height: width, format: Format.RGBA8 });
            return result;
        };
        const externalA = texture(1),
            externalB = texture(2),
            target = texture(64),
            explicit = texture(4);
        externalA.addRef();
        externalB.addRef();
        const authoredA = new Vec4(1, 1, 1, 1),
            authoredB = new Vec4(2, 2, 0.5, 0.5);
        const make = (external: Texture2D, info: Vec4) => {
            const material = new Material();
            material.initialize({ effectAsset: gltfPhysicalEffect(), defines: { USE_AIR_TRANSMISSION: true } });
            material.setProperty('cc_sceneColorTex', external);
            material.setProperty('airSceneColorInfo', info);
            material.setProperty('airTransmissionOptics', new Vec4(0, 0.8, 1.2, 1.4));
            return material;
        };
        const originalA = make(externalA, authoredA),
            originalB = make(externalB, authoredB);
        renderer.setSharedMaterial(originalA, 0);
        renderer.setSharedMaterial(originalB, 1);
        const liveA = renderer.getMaterialInstance(0)!,
            liveB = renderer.getMaterialInstance(1)!;
        director.runSceneImmediate(scene);
        expect(modelNode.scene).toBe(scene);
        const state = capture as any;
        const rect = new Rect(0, 0, 1, 1);
        state._main = {
            isValid: true,
            node: mainNode,
            camera: { window: { width: 64, height: 64 } },
            visibility: 0,
            priority: 1,
            rect,
        };
        state._off = { camera: {}, priority: 0, rect };
        state._rt = target;
        state._w = state._h = 64;
        const cloneA = new Material(),
            cloneB = new Material(),
            explicitClone = new Material(),
            ordinary = new Material();
        let instanceClone: MaterialInstance | undefined;
        try {
            capture.lateUpdate();
            expect(liveA.getProperty('cc_sceneColorTex')).toBe(target);
            expect(liveB.getProperty('cc_sceneColorTex')).toBe(target);
            cloneA.copy(liveA);
            cloneB.copy(liveB);
            instanceClone = new MaterialInstance({ parent: liveA });
            // An explicit authored override made since lateUpdate must not be mistaken for the borrowed capture.
            liveB.setProperty('cc_sceneColorTex', explicit);
            const explicitInfo = new Vec4(4, 4, 0.25, 0.25);
            liveB.setProperty('airSceneColorInfo', explicitInfo);
            explicitClone.copy(liveB);
            // A template which is not managed by capture must continue ordinary copy semantics.
            originalB.setProperty('cc_sceneColorTex', target);
            ordinary.copy(originalB);
            expect(ordinary.getProperty('cc_sceneColorTex')).toBe(target);
            expect(explicitClone.getProperty('cc_sceneColorTex')).toBe(explicit);
            expect(explicitClone.getProperty('airSceneColorInfo')).toEqual(explicitInfo);
            expect(cloneA.getProperty('cc_sceneColorTex')).toBe(externalA);
            expect(cloneB.getProperty('cc_sceneColorTex')).toBe(externalB);
            expect(instanceClone.getProperty('cc_sceneColorTex')).toBe(externalA);
            expect(cloneA.getProperty('airSceneColorInfo')).toEqual(authoredA);
            expect(cloneB.getProperty('airSceneColorInfo')).toEqual(authoredB);
            expect(cloneA.getProperty('airTransmissionOptics')).toEqual(new Vec4(0, 0.8, 1.2, 1.4));
            expect(liveA.getProperty('cc_sceneColorTex')).toBe(target);
            capture.onDisable();
            expect(liveA.getProperty('cc_sceneColorTex')).toBe(externalA);
            expect(liveB.getProperty('cc_sceneColorTex')).toBe(externalB);
            expect(externalA.refCount).toBe(1);
            expect(externalB.refCount).toBe(1);
        } finally {
            capture.onDisable();
            state._main = state._off = state._rt = null;
            enabled.mockRestore();
            instanceClone?.destroy();
            cloneA.destroy();
            cloneB.destroy();
            explicitClone.destroy();
            ordinary.destroy();
            originalA.destroy();
            originalB.destroy();
            externalA.decRef();
            externalB.decRef();
            target.destroy();
            explicit.destroy();
            scene.destroy();
        }
    });
});
