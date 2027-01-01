/** Camera-owned material binding for deferred WebGPU draws. The original
 * material/PSO and local descriptor remain unchanged. Only the scene-color
 * sampler and its material uniform block are private to a view. */
import {
    BufferInfo, BufferUsageBit, DESCRIPTOR_BUFFER_TYPE, DESCRIPTOR_SAMPLER_TYPE,
    DescriptorSetInfo, MemoryUsageBit, Type,
} from '../../cocos/gfx';
import type { Buffer, DescriptorSet, Device, Sampler, Texture } from '../../cocos/gfx';
import type { Pass } from '../../cocos/render-scene/core/pass';
import { getBindingFromHandle, getOffsetFromHandle, getTypeFromHandle } from '../../cocos/render-scene/core/pass-utils';

function unsupported(detail: string): never {
    throw new Error('[AIR_E_TRANSMISSION_WEBGPU_VIEW] ' + detail);
}

function field(pass: Pass, name: string): { binding: number; offset: number } {
    const handle = pass.getHandle(name);
    if (!handle || getTypeFromHandle(handle) !== Type.FLOAT4) unsupported('unknown material field ' + name);
    const binding = getBindingFromHandle(handle), offset = getOffsetFromHandle(handle);
    const block = pass.blocksInt[binding];
    if (!block || offset + 4 > block.length) unsupported('invalid material block for ' + name);
    return { binding, offset };
}

export class AirTransmissionViewDescriptor {
    readonly descriptor: DescriptorSet;
    private readonly buffer: Buffer;
    private readonly storage: Int32Array;
    private readonly floats: Float32Array;
    private readonly source: DescriptorSet;
    private readonly infoField: { binding: number; offset: number };
    private readonly opticsField: { binding: number; offset: number };
    private readonly colorBinding: number;
    private frame = -1;

    constructor(private readonly pass: Pass, device: Device) {
        this.source = pass.descriptorSet;
        this.infoField = field(pass, 'airSceneColorInfo');
        this.opticsField = field(pass, 'airTransmissionOptics');
        this.colorBinding = pass.getBinding('cc_sceneColorTex');
        if (this.infoField.binding !== this.opticsField.binding || this.colorBinding < 0
            || !this.source.layout.bindings.some(b => b.binding === this.colorBinding && !!(b.descriptorType & DESCRIPTOR_SAMPLER_TYPE))) {
            unsupported('unsupported scene-color material layout');
        }
        const sourceBuffer = this.source.getBuffer(this.infoField.binding);
        const block = pass.blocksInt[this.infoField.binding];
        if (!sourceBuffer || sourceBuffer.size < block.byteLength || sourceBuffer.size % 4 !== 0) {
            unsupported('invalid material uniform buffer range');
        }
        this.storage = new Int32Array(sourceBuffer.size / 4);
        this.floats = new Float32Array(this.storage.buffer);
        this.buffer = device.createBuffer(new BufferInfo(BufferUsageBit.UNIFORM | BufferUsageBit.TRANSFER_DST,
            MemoryUsageBit.HOST | MemoryUsageBit.DEVICE, sourceBuffer.size, sourceBuffer.size));
        try {
            this.descriptor = device.createDescriptorSet(new DescriptorSetInfo(this.source.layout));
        } catch (error) {
            this.buffer.destroy();
            throw error;
        }
    }

    matches(): boolean {
        return this.pass.descriptorSet === this.source
            && this.descriptor.layout === this.source.layout
            && this.source.getBuffer(this.infoField.binding)?.size === this.storage.byteLength;
    }

    update(frame: number, texture: Texture, sampler: Sampler, width: number, height: number): DescriptorSet {
        if (!this.matches()) unsupported('stale scene-color material layout');
        if (this.frame === frame) return this.descriptor;
        const sourceBlock = this.pass.blocksInt[this.infoField.binding];
        // Preserve integer bit patterns, other material values and any padding.
        // Projected/mip optics are outside this experimental basic path.
        if (this.pass.blocks[this.opticsField.binding][this.opticsField.offset] !== 0) unsupported('projected/mip optics are unsupported');
        this.storage.fill(0);
        this.storage.set(sourceBlock);
        this.floats.set([width, height, 1 / width, 1 / height], this.infoField.offset);
        this.buffer.update(this.storage);
        for (const binding of this.source.layout.bindings) {
            for (let i = 0; i < binding.count; i++) {
                const k = binding.binding;
                if (binding.descriptorType & DESCRIPTOR_BUFFER_TYPE) {
                    this.descriptor.bindBuffer(k, k === this.infoField.binding && i === 0
                        ? this.buffer : this.source.getBuffer(k, i), i);
                }
                if (binding.descriptorType & DESCRIPTOR_SAMPLER_TYPE) {
                    this.descriptor.bindTexture(k, k === this.colorBinding && i === 0
                        ? texture : this.source.getTexture(k, i), i);
                    this.descriptor.bindSampler(k, k === this.colorBinding && i === 0
                        ? sampler : this.source.getSampler(k, i), i);
                }
            }
        }
        this.descriptor.update();
        this.frame = frame;
        return this.descriptor;
    }

    destroy(): void {
        this.descriptor.destroy();
        this.buffer.destroy();
    }
}
