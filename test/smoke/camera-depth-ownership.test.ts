import { ClearFlagBit } from '../../src/cocos/gfx';
import { Camera } from '../../src/cocos/render-scene/scene';
import { ForwardPass } from '../../src/cocos/rendering/post-process/passes/forward-pass';
import { PostProcessBuilder } from '../../src/cocos/rendering/post-process/post-process-builder';
import { passContext } from '../../src/cocos/rendering/post-process/utils/pass-context';
let nextCameraId = 0;
const winA = {},
    winB = {},
    scene = {};
function camera(window: object, clearFlag = ClearFlagBit.NONE, otherScene = scene) {
    return { window, scene: otherScene, clearFlag, cameraId: ++nextCameraId } as unknown as Camera;
}
beforeEach(() => {
    passContext.depthSlotName = '';
    passContext.shadingScale = 1;
    Object.assign(passContext.viewport, { x: 0, y: 0, width: 96, height: 96 });
});
test('separate targets and viewport/scale never reuse preceding camera depth', () => {
    const pass = new ForwardPass(),
        a = camera(winA, ClearFlagBit.DEPTH_STENCIL),
        b = camera(winB);
    expect(pass.calcDepthSlot(a)).toBe(false);
    const da = pass.slotName(a, 1);
    expect(pass.calcDepthSlot(b)).toBe(false);
    const db = pass.slotName(b, 1);
    expect(db).not.toBe(da);
    const same = camera(winB);
    expect(pass.calcDepthSlot(same)).toBe(true);
    expect(pass.slotName(same, 1)).toBe(db);
    Object.assign(passContext.viewport, { x: 1, y: 0, width: 95, height: 96 });
    expect(pass.calcDepthSlot(same)).toBe(false);
    passContext.shadingScale = 0.75;
    expect(pass.calcDepthSlot(same)).toBe(false);
    expect(pass.calcDepthSlot(camera(winB, ClearFlagBit.NONE, {}))).toBe(false);
});
test('same render target DONT_CLEAR intentional layering is retained, but frame start clears managed scope', () => {
    const pass = new ForwardPass(),
        a = camera(winA, ClearFlagBit.DEPTH_STENCIL),
        overlay = camera(winA);
    expect(pass.calcDepthSlot(a)).toBe(false);
    const name = pass.slotName(a, 1);
    expect(pass.calcDepthSlot(overlay)).toBe(true);
    expect(pass.slotName(overlay, 1)).toBe(name);
    passContext.depthSlotName = '';
    expect(pass.calcDepthSlot(overlay)).toBe(false);
    expect(pass.slotName(overlay, 1)).not.toBe(name);
});
test('explicit registered camera pipeline preserved; unknown is diagnosed before graph work', () => {
    const b = new PostProcessBuilder(),
        mk = (pipeline: string, usePostProcess: boolean) => ({ pipeline, usePostProcess }) as Camera;
    expect(b.getCameraPipelineName(mk('forward', false))).toBe('forward');
    expect(b.getCameraPipelineName(mk('default', true))).toBe('default');
    expect(b.getCameraPipelineName(mk('', true))).toBe('forward');
    expect(b.getCameraPipelineName(mk('', false))).toBe('default');
    expect(() => b.getCameraPipelineName(mk('unknown', true))).toThrow('POST_PROCESS_PIPELINE_UNKNOWN');
});
