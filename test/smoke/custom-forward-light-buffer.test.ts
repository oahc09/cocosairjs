import type { CommandBuffer } from '../../src/cocos/gfx';
import { LightResource } from '../../src/cocos/rendering/custom/scene-culling';
import { SetLightUBO } from '../../src/cocos/rendering/custom/define';
import { UBOForwardLightEnum } from '../../src/cocos/rendering/define';
import * as sceneDataUtils from '../../src/cocos/rendering/pipeline-scene-data-utils';
import type { PipelineSceneData } from '../../src/cocos/rendering/pipeline-scene-data';
import { LightType } from '../../src/cocos/render-scene/scene/light';
import { PointLight } from '../../src/cocos/render-scene/scene/point-light';
import { RangedDirectionalLight } from '../../src/cocos/render-scene/scene/ranged-directional-light';

function lights() {
    const point = new PointLight();
    point.initialize();
    point.luminanceHDR = 2;
    point.luminanceLDR = 3;
    point.range = 8;
    const ranged = new RangedDirectionalLight();
    // Supply the external scene HDR selection only during real construction.
    const hdr = jest
        .spyOn(sceneDataUtils, 'getPipelineSceneData')
        .mockReturnValue({ isHDR: true } as PipelineSceneData);
    try {
        ranged.initialize();
    } finally {
        hdr.mockRestore();
    }
    ranged.illuminanceHDR = 10000;
    ranged.illuminanceLDR = 4;
    return { point, ranged };
}

test('actual custom light packing keeps directional lux separate from punctual HDR meter scale', () => {
    const { point, ranged } = lights();
    const exposure = 0.25,
        stride = 64;
    const buffer = new Float32Array(stride * 2);
    SetLightUBO(point, true, exposure, null, buffer, 0, stride * 4);
    SetLightUBO(ranged, true, exposure, null, buffer, stride, stride * 4);
    expect(buffer[UBOForwardLightEnum.LIGHT_COLOR_OFFSET + 3]).toBe(5000);
    expect(buffer[stride + UBOForwardLightEnum.LIGHT_COLOR_OFFSET + 3]).toBe(2500);
    expect(
        Array.from(
            buffer.slice(
                stride + UBOForwardLightEnum.LIGHT_BOUNDING_SIZE_VS_OFFSET,
                stride + UBOForwardLightEnum.COUNT,
            ),
        ),
    ).toEqual([0.5, 0.5, 0.5, 0]);
    SetLightUBO(point, false, exposure, null, buffer, 0, stride * 4);
    SetLightUBO(ranged, false, exposure, null, buffer, stride, stride * 4);
    expect(buffer[UBOForwardLightEnum.LIGHT_COLOR_OFFSET + 3]).toBe(3);
    expect(buffer[stride + UBOForwardLightEnum.LIGHT_COLOR_OFFSET + 3]).toBe(4);
});

test.each([80, 256])(
    'actual light resource uploads the full byte span of two distinct aligned records (%d)',
    (elementSize) => {
        const { point, ranged } = lights();
        const resource = new LightResource();
        // External native allocation boundary only. The actual resource packs,
        // deduplicates and submits the same arrays as the real custom renderer.
        const gpuBuffer = {};
        const cpuBuffer = new Float32Array((16 * elementSize) / 4);
        Object.assign(resource, { lightBuffer: gpuBuffer, elementSize, cpuBuffer });
        expect(resource.addLight(point, true, 0.25, null)).toBe(0);
        expect(resource.addLight(ranged, true, 0.25, null)).toBe(elementSize);
        expect(resource.addLight(point, true, 0.25, null)).toBe(0);
        const updateBuffer = jest.fn();
        resource.buildLightBuffer({ updateBuffer } as unknown as CommandBuffer);
        expect(updateBuffer).toHaveBeenCalledTimes(1);
        expect(updateBuffer).toHaveBeenCalledWith(gpuBuffer, cpuBuffer, elementSize * 2);
        const [, data, bytes] = updateBuffer.mock.calls[0];
        const nativeUpload = new Float32Array((data as Float32Array).buffer.slice(0, bytes as number));
        expect(nativeUpload[UBOForwardLightEnum.LIGHT_POS_OFFSET + 3]).toBe(LightType.POINT);
        expect(nativeUpload[elementSize / 4 + UBOForwardLightEnum.LIGHT_POS_OFFSET + 3]).toBe(
            LightType.RANGED_DIRECTIONAL,
        );
        expect(
            Array.from(
                nativeUpload.slice(
                    elementSize / 4 + UBOForwardLightEnum.LIGHT_BOUNDING_SIZE_VS_OFFSET,
                    elementSize / 4 + UBOForwardLightEnum.COUNT,
                ),
            ),
        ).toEqual([0.5, 0.5, 0.5, 0]);
    },
);
