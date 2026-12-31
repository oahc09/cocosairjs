import {
    API,
    BufferTextureCopy,
    Device,
    FormatFeatureBit,
    Sampler,
    SamplerInfo,
    SampleCount,
    Texture,
    TextureInfo,
    TextureType,
    TextureUsageBit,
    TextureViewInfo,
} from '../../cocos/gfx';
import type { WebGL2Device } from '../../cocos/gfx/webgl2/webgl2-device';
import type { WebGPUDevice } from '../../cocos/gfx/webgpu/webgpu-device';
import type { AirSessionScope } from '../session-scope';
import { assertWebGL2ContextActive } from '../rendering/webgl2-context-health';
import { assertWebGPUDeviceActive } from '../rendering/webgpu-resource-lifetime';

export interface AirTextureSubresourceView {
    baseLevel: number;
    levelCount: number;
    baseLayer: number;
    layerCount: number;
}
export interface AirSharedTextureLease {
    /** Borrowed access for binding only. Do not resize or destroy these handles. */
    readonly texture: Texture;
    /** Device-owned cached sampler, independent of the source allocation. */
    readonly sampler: Sampler;
    release(): void;
}
export interface AirSharedTextureSource {
    readonly state: Readonly<{ ownerReleased: boolean; leases: number; destroyed: boolean }>;
    /** Upload through existing GFX validation; no private CPU shadow or implicit copy. */
    upload(buffers: ArrayBufferView[], regions: BufferTextureCopy[]): void;
    acquire(options?: {
        sampler?: SamplerInfo;
        view?: AirTextureSubresourceView;
        scope?: AirSessionScope;
    }): AirSharedTextureLease;
    /** Drops the source owner's reference, not other live consumer references. */
    release(): void;
}
const fail = (code: string, message: string): never => {
    throw Object.assign(new Error(`[${code}] ${message}`), { code });
};
function nativeDevice(device: Device): object {
    if (device.gfxAPI === API.WEBGPU) return assertWebGPUDeviceActive(device as WebGPUDevice);
    if (device.gfxAPI === API.WEBGL2) {
        const gl = (device as WebGL2Device).gl;
        assertWebGL2ContextActive(gl);
        return gl;
    }
    return fail('AIR_E_TEXTURE_LEASE_BACKEND', 'Shared native textures require WebGL2 or WebGPU.');
}

/** One owned immutable allocation, independent binding leases and sampler choice.
 * A caller wanting another storage generation creates a new source. The existing
 * GFX view remains borrowed; its parent is kept alive by this explicit scope.
 * Full-source views work in both backends. Arbitrary sampling subresources are
 * WebGPU 2D/array only here; no fake WebGL texture-view support or format reinterpretation. */
export function createAirSharedTexture(
    device: Device,
    info: TextureInfo,
    ownerScope?: AirSessionScope,
): AirSharedTextureSource {
    const native = nativeDevice(device),
        desc = new TextureInfo().copy(info);
    if (!(desc.usage & TextureUsageBit.SAMPLED) || desc.samples !== SampleCount.X1 || desc.externalRes) {
        fail('AIR_E_TEXTURE_LEASE_SOURCE', 'Expected owned single-sampled texture with SAMPLED usage.');
    }
    if (!(device.getFormatFeatures(desc.format) & FormatFeatureBit.SAMPLED_TEXTURE)) {
        fail('AIR_E_TEXTURE_LEASE_FORMAT', 'Device cannot sample this format.');
    }
    const source = device.createTexture(desc),
        handle = source.getTextureHandle();
    if (!handle) {
        source.destroy();
        fail('AIR_E_TEXTURE_LEASE_SOURCE', 'Device did not allocate an owned texture.');
    }
    let ownerReleased = false,
        destroyed = false,
        leases = 0,
        unregisterOwner: (() => void) | undefined;
    function current(): void {
        if (destroyed) fail('AIR_E_TEXTURE_LEASE_DISPOSED', 'Source has been released.');
        if (
            nativeDevice(device) !== native ||
            source.getTextureHandle() !== handle ||
            source.info.width !== desc.width ||
            source.info.height !== desc.height ||
            source.info.depth !== desc.depth ||
            source.info.format !== desc.format ||
            source.info.levelCount !== desc.levelCount ||
            source.info.layerCount !== desc.layerCount
        ) {
            fail(
                'AIR_E_TEXTURE_LEASE_GENERATION',
                'Source storage changed; create a new owner instead of reusing stale views.',
            );
        }
    }
    function finish() {
        if (ownerReleased && leases === 0 && !destroyed) {
            destroyed = true;
            source.destroy();
        }
    }
    function releaseOwner() {
        if (ownerReleased) return;
        ownerReleased = true;
        unregisterOwner?.();
        unregisterOwner = undefined;
        finish();
    }
    try {
        if (ownerScope) unregisterOwner = ownerScope.own(releaseOwner, 'shared-texture-source');
    } catch (error) {
        releaseOwner();
        throw error;
    }
    return {
        get state() {
            return Object.freeze({ ownerReleased, leases, destroyed });
        },
        upload(buffers, regions) {
            if (ownerReleased) fail('AIR_E_TEXTURE_LEASE_OWNER', 'Source owner no longer admits uploads.');
            current();
            if (!(desc.usage & TextureUsageBit.TRANSFER_DST))
                fail('AIR_E_TEXTURE_LEASE_USAGE', 'Source does not allow uploads.');
            device.copyBuffersToTexture(buffers, source, regions);
        },
        acquire(options = {}) {
            if (ownerReleased) fail('AIR_E_TEXTURE_LEASE_OWNER', 'Source owner no longer admits leases.');
            current();
            let nativeView: Texture | undefined,
                unregister: (() => void) | undefined,
                released = false;
            if (options.view) {
                const v = options.view,
                    values = [v.baseLevel, v.levelCount, v.baseLayer, v.layerCount];
                if (
                    device.gfxAPI !== API.WEBGPU ||
                    (desc.type !== TextureType.TEX2D && desc.type !== TextureType.TEX2D_ARRAY)
                ) {
                    fail(
                        'AIR_E_TEXTURE_LEASE_VIEW_UNSUPPORTED',
                        'Sampling subresource views require WebGPU 2D/array storage.',
                    );
                }
                if (
                    !values.every(Number.isSafeInteger) ||
                    v.baseLevel < 0 ||
                    v.baseLayer < 0 ||
                    v.levelCount < 1 ||
                    v.layerCount < 1 ||
                    v.baseLevel + v.levelCount > desc.levelCount ||
                    v.baseLayer + v.layerCount > desc.layerCount
                ) {
                    fail('AIR_E_TEXTURE_LEASE_VIEW_RANGE', 'Requested subresources exceed the original allocation.');
                }
                nativeView = device.createTexture(
                    new TextureViewInfo(
                        source,
                        v.layerCount === 1 ? TextureType.TEX2D : TextureType.TEX2D_ARRAY,
                        desc.format,
                        v.baseLevel,
                        v.levelCount,
                        v.baseLayer,
                        v.layerCount,
                    ),
                );
            }
            let sampler: Sampler;
            try {
                sampler = device.getSampler(options.sampler ?? new SamplerInfo());
            } catch (error) {
                nativeView?.destroy();
                throw error;
            }
            leases++;
            function live() {
                if (released) fail('AIR_E_TEXTURE_LEASE_DISPOSED', 'Consumer lease released.');
                current();
            }
            function release() {
                if (released) return;
                released = true;
                unregister?.();
                try {
                    nativeView?.destroy();
                } finally {
                    leases--;
                    finish();
                }
            }
            try {
                if (options.scope) unregister = options.scope.own(release, 'shared-texture-view');
            } catch (error) {
                release();
                throw error;
            }
            return {
                get texture() {
                    live();
                    return nativeView ?? source;
                },
                get sampler() {
                    live();
                    return sampler;
                },
                release,
            };
        },
        release: releaseOwner,
    };
}
