import { uploadOwnedDynamicStream } from '../../src/cocos/3d/misc/mesh-validation';
describe('exclusive-owned native dirty stream contract', () => {
    test('changed aligned words only; adjacent data coalesced and odd uint16 tail uses implicit native size', () => {
        const shadow = new Uint8Array(18),
            next = new Uint8Array(18);
        next[1] = 7;
        next[7] = 3;
        next[17] = 9;
        const calls: Array<[number, number | undefined, number, number[]]> = [];
        const buffer = {
            update: (data: Uint8Array, size?: number, offset = 0) => calls.push([offset, size, data.length, [...data]]),
        };
        const receipt = uploadOwnedDynamicStream(buffer, shadow, next, 18);
        expect(receipt).toEqual({ calls: 2, bytes: 10, paddedBytes: 12 });
        expect(calls).toEqual([
            [0, 8, 8, [0, 7, 0, 0, 0, 0, 0, 3]],
            [16, undefined, 2, [0, 9]],
        ]);
        calls.length = 0;
        expect(uploadOwnedDynamicStream(buffer, shadow, next, 18)).toEqual({ calls: 0, bytes: 0, paddedBytes: 0 });
        expect(calls).toHaveLength(0);
        expect(shadow).toEqual(next);
    });
    test('coherent changed XYZ elements avoid fragmented component writes without overwriting untouched vertices', () => {
        const initial = new Float32Array(12),
            changed = initial.slice();
        changed[0] = 1;
        changed[2] = 2;
        changed[3] = 3;
        changed[11] = 4;
        const shadow = new Uint8Array(initial.buffer),
            next = new Uint8Array(changed.buffer),
            calls: number[][] = [];
        const buffer = { update: (data: Uint8Array, size?: number, offset = 0) => calls.push([offset, data.length]) };
        expect(uploadOwnedDynamicStream(buffer, shadow, next, 48, 12)).toEqual({
            calls: 2,
            bytes: 36,
            paddedBytes: 36,
        });
        expect(calls).toEqual([
            [0, 24],
            [36, 12],
        ]);
        expect(shadow).toEqual(next);
        calls.length = 0;
        expect(uploadOwnedDynamicStream(buffer, shadow, next, 48, 12).calls).toBe(0);
    });
    test('growth always uploads newly-live zero bytes; shrink does not alter retained tail', () => {
        const next = new Uint8Array(12),
            shadow = new Uint8Array(12);
        const calls: number[] = [];
        const buffer = {
            update: (data: Uint8Array, size?: number, offset = 0) => calls.push(offset, data.length, size ?? -1),
        };
        expect(uploadOwnedDynamicStream(buffer, shadow, next, 6)).toEqual({ calls: 1, bytes: 8, paddedBytes: 8 });
        expect(calls).toEqual([4, 8, 8]);
    });
});
