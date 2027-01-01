import { DescriptorType, Type } from '../../src/cocos/gfx';
import type { Pass } from '../../src/cocos/render-scene/core/pass';
import type { Device, DescriptorSet, Sampler, Texture } from '../../src/cocos/gfx';
import { genHandle } from '../../src/cocos/render-scene/core/pass-utils';
import { AirTransmissionViewDescriptor } from '../../src/air/rendering/transmission-view-descriptor';
import {
    beginAirTransmissionDescriptorScope,
    resolveAirTransmissionDrawDescriptor,
} from '../../src/air/rendering/transmission-pass-filter';

function fixture() {
    const layout = {
        bindings: [
            { binding: 0, count: 1, descriptorType: DescriptorType.UNIFORM_BUFFER },
            { binding: 1, count: 1, descriptorType: DescriptorType.SAMPLER_TEXTURE },
            { binding: 2, count: 1, descriptorType: DescriptorType.SAMPLER_TEXTURE },
        ],
    };
    const oldColor = {},
        otherColor = {},
        oldSampler = {},
        otherSampler = {},
        oldBuffer = { size: 48 };
    const slots = (preset = false) => {
        const bs = new Map<number, unknown>(),
            ts = new Map<number, unknown>(),
            ss = new Map<number, unknown>();
        const set = {
            layout,
            getBuffer: (k: number) => bs.get(k),
            getTexture: (k: number) => ts.get(k),
            getSampler: (k: number) => ss.get(k),
            bindBuffer: (k: number, v: unknown) => bs.set(k, v),
            bindTexture: (k: number, v: unknown) => ts.set(k, v),
            bindSampler: (k: number, v: unknown) => ss.set(k, v),
            update: jest.fn(),
            destroy: jest.fn(),
        };
        if (preset) {
            bs.set(0, oldBuffer);
            ts.set(1, oldColor);
            ts.set(2, otherColor);
            ss.set(1, oldSampler);
            ss.set(2, otherSampler);
        }
        return set;
    };
    const src = slots(true),
        block = new Float32Array([5, 6, 7, 8, 0, 0.8, 1.2, 1.4, 1.1, 3.3, 7.7, 9.9]);
    const integers = new Int32Array(block.buffer);
    integers[11] = 0x12345678;
    const buffers: { update: jest.Mock; destroy: jest.Mock; size: number }[] = [];
    const sets: ReturnType<typeof slots>[] = [];
    const device = {
        createBuffer: () => {
            const buffer = { size: 48, update: jest.fn(), destroy: jest.fn() };
            buffers.push(buffer);
            return buffer;
        },
        createDescriptorSet: () => {
            const d = slots();
            sets.push(d);
            return d;
        },
    } as unknown as Device;
    const pass = {
        descriptorSet: src,
        blocks: [block],
        blocksInt: [integers],
        defines: { USE_AIR_TRANSMISSION: true },
        getHandle: (name: string) =>
            name === 'airSceneColorInfo' ? genHandle(0, Type.FLOAT4, 1, 0) : genHandle(0, Type.FLOAT4, 1, 4),
        getBinding: () => 1,
    } as unknown as Pass;
    return {
        src,
        device,
        pass,
        block,
        integers,
        buffers,
        sets,
        otherColor,
        oldColor,
        oldBuffer,
        otherSampler,
        oldSampler,
    };
}

describe('immutable camera-local WebGPU transmission material descriptor', () => {
    test('two views use independent real-binding recipes while preserving source data and exact integer bits', () => {
        const f = fixture(),
            a = new AirTransmissionViewDescriptor(f.pass, f.device),
            b = new AirTransmissionViewDescriptor(f.pass, f.device);
        const at = {} as Texture,
            bt = {} as Texture,
            as = {} as Sampler,
            bs = {} as Sampler;
        const original = f.integers.slice();
        a.update(1, at, as, 96, 96);
        b.update(1, bt, bs, 128, 80);
        expect(f.src.getBuffer(0)).toBe(f.oldBuffer);
        expect(f.src.getTexture(1)).toBe(f.oldColor);
        expect(f.src.getSampler(1)).toBe(f.oldSampler);
        expect(f.integers).toEqual(original);
        expect(f.sets[0].getBuffer(0)).toBe(f.buffers[0]);
        expect(f.sets[1].getBuffer(0)).toBe(f.buffers[1]);
        expect(f.sets[0].getTexture(1)).toBe(at);
        expect(f.sets[1].getTexture(1)).toBe(bt);
        expect(f.sets.every((d) => d.getTexture(2) === f.otherColor && d.getSampler(2) === f.otherSampler)).toBe(true);
        const actualA = f.buffers[0].update.mock.calls[0][0] as Int32Array;
        const actualB = f.buffers[1].update.mock.calls[0][0] as Int32Array;
        expect(Array.from(new Float32Array(actualA.buffer).subarray(0, 4))).toEqual(
            Array.from(new Float32Array([96, 96, 1 / 96, 1 / 96])),
        );
        expect(Array.from(new Float32Array(actualB.buffer).subarray(0, 4))).toEqual(
            Array.from(new Float32Array([128, 80, 1 / 128, 1 / 80])),
        );
        expect(actualA.slice(4)).toEqual(original.slice(4));
        expect(actualB.slice(4)).toEqual(original.slice(4));
        a.update(1, at, as, 96, 96);
        expect(f.buffers[0].update).toHaveBeenCalledTimes(1);
        f.block[8] = 3.1;
        b.update(2, bt, bs, 144, 88);
        expect(f.buffers[1].update).toHaveBeenCalledTimes(2);
        expect(f.buffers[0].update).toHaveBeenCalledTimes(1);
        a.destroy();
        expect(f.buffers[0].destroy).toHaveBeenCalledTimes(1);
        expect(f.sets[0].destroy).toHaveBeenCalledTimes(1);
        expect(f.buffers[1].destroy).not.toHaveBeenCalled();
        b.destroy();
    });

    test('fails closed for unsupported optics, and nested scopes restore original draw descriptor', () => {
        const f = fixture(),
            a = new AirTransmissionViewDescriptor(f.pass, f.device),
            b = new AirTransmissionViewDescriptor(f.pass, f.device);
        f.block[4] = 2;
        expect(() => a.update(1, {} as Texture, {} as Sampler, 96, 96)).toThrow(/projected\/mip/);
        expect(f.buffers[0].update).not.toHaveBeenCalled();
        const normal = f.src as unknown as DescriptorSet;
        expect(resolveAirTransmissionDrawDescriptor(f.pass)).toBe(normal);
        const endA = beginAirTransmissionDescriptorScope(() => a.descriptor);
        try {
            expect(resolveAirTransmissionDrawDescriptor(f.pass)).toBe(a.descriptor);
            const endB = beginAirTransmissionDescriptorScope(() => b.descriptor);
            try {
                expect(resolveAirTransmissionDrawDescriptor(f.pass)).toBe(b.descriptor);
            } finally {
                endB();
            }
            expect(resolveAirTransmissionDrawDescriptor(f.pass)).toBe(a.descriptor);
        } finally {
            endA();
        }
        expect(resolveAirTransmissionDrawDescriptor(f.pass)).toBe(normal);
        a.destroy();
        b.destroy();
    });
});
