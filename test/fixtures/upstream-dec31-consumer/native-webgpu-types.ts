// This optional test uses the consumer's official @webgpu/types declarations.
// Neither the SDK package nor its normal typed consumer needs this dependency.
import { createAirWebGPURenderTarget, type AirVolumetricParticleField, type AirApp } from 'cocosair.js';
declare const field: AirVolumetricParticleField;
declare const nativeDevice: GPUDevice;
declare const nativeTexture: GPUTexture;
const actualAtlas: GPUTexture = field.atlasTexture;
const officialView: GPUTextureView = field.atlasTexture.createView();
const unchangedNative: typeof field.atlasTexture = nativeTexture;
const view = nativeDevice.createBindGroup({
    layout: nativeDevice.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} }] }),
    entries: [{ binding: 0, resource: field.atlasTexture.createView() }],
});
async function native(app: AirApp) {
    const actualDevice: GPUDevice = (await createAirWebGPURenderTarget(app, { width: 16, height: 16 })).device;
    return actualDevice;
}
// @ts-expect-error official texture width not any
const wrongWidth: string = field.atlasTexture.width;
void [actualAtlas, officialView, unchangedNative, view, native, wrongWidth];
