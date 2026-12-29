import { Buffer } from '../../src/cocos/gfx/base/buffer';
import {
    AirBufferUpdateBatch,
    AirUpdatableBuffer,
    mergeAirBufferUpdateRanges,
} from '../../src/air/rendering/buffer-update-ranges';

/**
 * D10-02 dynamic buffer update ranges (R05-R07). The fake buffer records the
 * exact (offset, bytes) uploads a flush issues and applies them to a CPU
 * image, so tests assert both call count and that unmodified bytes survive.
 * CPU timings are headless/jsdom numbers for the merge path only; they are
 * not GPU or physical-device evidence.
 */
class FakeBuffer extends Buffer implements AirUpdatableBuffer {
    image: Uint8Array;
    uploads: Array<{ offset: number; bytes: number }> = [];

    constructor(size: number) {
        super();
        this._size = size;
        this.image = new Uint8Array(size).fill(0xaa);
    }

    initialize(): void {}

    destroy(): void {}

    resize(size: number): void {
        if (this.size === size) return;
        this._size = size;
        const next = new Uint8Array(size).fill(0xaa);
        next.set(this.image.subarray(0, Math.min(size, this.image.byteLength)));
        this.image = next;
    }

    update(buffer: Uint8Array, size = buffer.byteLength, offset = 0): void {
        this.uploads.push({ offset, bytes: size });
        this.image.set(buffer.subarray(0, size), offset);
    }
}

describe('D10-02 buffer update ranges', () => {
    test('R05: 100 adjacent ranges merge into one equivalent upload', () => {
        const buffer = new FakeBuffer(4096);
        const batch = new AirBufferUpdateBatch(buffer);
        for (let i = 0; i < 100; i++) batch.queue(i * 16, new Uint8Array(16).fill(i));
        const result = batch.flush();
        expect(result).toEqual({ queued: 100, calls: 1, bytes: 1600 });
        expect(buffer.uploads).toEqual([{ offset: 0, bytes: 1600 }]);
        for (let i = 0; i < 100; i++) expect(buffer.image[i * 16]).toBe(i);
        expect(buffer.image[1600]).toBe(0xaa); // untouched bytes preserved
    });

    test('R05: overlapping ranges resolve later-wins, unsorted input ok', () => {
        const merged = mergeAirBufferUpdateRanges([
            { offset: 8, data: new Uint8Array([1, 1, 1, 1]) },
            { offset: 0, data: new Uint8Array(16).fill(2) },
            { offset: 4, data: new Uint8Array([3, 3]) },
        ]);
        expect(merged).toHaveLength(1);
        expect(merged[0].offset).toBe(0);
        expect(Array.from(merged[0].data)).toEqual([2, 2, 2, 2, 3, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2]);
    });

    test('R06: sparse ranges stay separate without a shadow', () => {
        const buffer = new FakeBuffer(1024);
        const batch = new AirBufferUpdateBatch(buffer, { maxGapBytes: 64 });
        batch.queue(0, new Uint8Array(16).fill(1)).queue(64, new Uint8Array(16).fill(2));
        expect(batch.flush()).toEqual({ queued: 2, calls: 2, bytes: 32 });
        expect(buffer.image[32]).toBe(0xaa);
    });

    test('R06: sparse ranges bridge only within threshold and with shadow gap bytes', () => {
        const shadow = new Uint8Array(1024).fill(0xaa);
        const buffer = new FakeBuffer(1024);
        const batch = new AirBufferUpdateBatch(buffer, { maxGapBytes: 64, shadow });
        batch.queue(0, new Uint8Array(16).fill(1)).queue(64, new Uint8Array(16).fill(2));
        expect(batch.flush()).toEqual({ queued: 2, calls: 1, bytes: 80 });
        expect(buffer.image[32]).toBe(0xaa); // gap rewritten from shadow, unchanged
        const wide = new AirBufferUpdateBatch(buffer, { maxGapBytes: 8, shadow });
        wide.queue(0, new Uint8Array(16)).queue(64, new Uint8Array(16));
        expect(wide.flush().calls).toBe(2); // gap 48 > threshold 8
    });

    test('shadow prefix: splitting a fully supplied tail does not change uploads', () => {
        const run = (split: boolean): FakeBuffer => {
            const buffer = new FakeBuffer(20);
            buffer.image.set([10, 11, 12, 13], 4);
            const batch = new AirBufferUpdateBatch(buffer, { maxGapBytes: 4, shadow: buffer.image.slice(0, 8) });
            const tail = Uint8Array.of(20, 21, 22, 23, 24, 25, 26, 27);
            if (split) {
                batch.queue(12, tail.subarray(4)).queue(8, tail.subarray(0, 4));
            } else {
                batch.queue(8, tail);
            }
            batch.queue(0, Uint8Array.of(1, 2, 3, 4));
            expect(batch.flush()).toEqual({ queued: split ? 3 : 2, calls: 1, bytes: 16 });
            return buffer;
        };
        const whole = run(false);
        const split = run(true);
        expect(split.uploads).toEqual(whole.uploads);
        expect(split.image).toEqual(whole.image);
        expect(Array.from(split.image)).toEqual([
            1, 2, 3, 4, 10, 11, 12, 13, 20, 21, 22, 23, 24, 25, 26, 27, 170, 170, 170, 170,
        ]);
    });

    test('shadow prefix: contiguous writes beyond the prefix do not read a gap', () => {
        const buffer = new FakeBuffer(20);
        const batch = new AirBufferUpdateBatch(buffer, { shadow: buffer.image.slice(0, 4) });
        batch.queue(8, Uint8Array.of(1, 2, 3, 4)).queue(12, Uint8Array.of(5, 6, 7, 8));
        expect(batch.flush()).toEqual({ queued: 2, calls: 1, bytes: 8 });
        expect(buffer.uploads).toEqual([{ offset: 8, bytes: 8 }]);
        expect(Array.from(buffer.image.subarray(8, 16))).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    });

    test('shadow prefix: an actual uncovered gap rejects the entire batch before uploading', () => {
        const buffer = new FakeBuffer(32);
        const before = buffer.image.slice();
        const batch = new AirBufferUpdateBatch(buffer, { maxGapBytes: 4, shadow: before.slice(0, 8) });
        batch.queue(0, new Uint8Array(4)).queue(12, new Uint8Array(4)).queue(20, new Uint8Array(4));
        expect(() => batch.flush()).toThrow('AIR_BUFFER_RANGE_SHADOW');
        expect(buffer.uploads).toEqual([]);
        expect(buffer.image).toEqual(before);
    });

    test('R06: non-zero byteOffset subviews and index data keep byte semantics', () => {
        const backing = new Float32Array([9, 9, 1.5, 2.5, 9]);
        const buffer = new FakeBuffer(256);
        const batch = new AirBufferUpdateBatch(buffer);
        batch.queue(32, backing.subarray(2, 4));
        batch.queue(64, new Uint16Array([7, 8, 9]));
        expect(batch.flush().calls).toBe(2);
        const floats = new Float32Array(buffer.image.buffer, 32, 2);
        expect(Array.from(floats)).toEqual([1.5, 2.5]);
        expect(Array.from(new Uint16Array(buffer.image.buffer, 64, 3))).toEqual([7, 8, 9]);
    });

    test('queued data is snapshotted against later source mutation', () => {
        const source = new Uint8Array([1, 2, 3, 4]);
        const buffer = new FakeBuffer(64);
        const batch = new AirBufferUpdateBatch(buffer);
        batch.queue(0, source);
        source.fill(9);
        batch.flush();
        expect(Array.from(buffer.image.subarray(0, 4))).toEqual([1, 2, 3, 4]);
    });

    test('R07: flush is a visibility boundary; update-draw-update never merges across it', () => {
        const buffer = new FakeBuffer(256);
        const batch = new AirBufferUpdateBatch(buffer);
        batch.queue(0, new Uint8Array(16).fill(1));
        expect(batch.flush().calls).toBe(1);
        // draw happens here in a real frame
        batch.queue(16, new Uint8Array(16).fill(2));
        expect(batch.flush().calls).toBe(1);
        expect(buffer.uploads).toEqual([
            { offset: 0, bytes: 16 },
            { offset: 16, bytes: 16 },
        ]);
    });

    test('R07: resize between queue and flush rejects the stale batch, no partial upload', () => {
        const buffer = new FakeBuffer(256);
        const batch = new AirBufferUpdateBatch(buffer);
        batch.queue(0, new Uint8Array(16));
        buffer.resize(512);
        expect(() => batch.flush()).toThrow(/AIR_BUFFER_RANGE_RESIZED/);
        expect(buffer.uploads).toHaveLength(0);
        expect(batch.pending).toBe(0);
    });

    test('R07: a resize round trip rejects queued stale bytes and does not merge fresh bytes into them', () => {
        for (const appendFreshRange of [false, true]) {
            const buffer = new FakeBuffer(256);
            const batch = new AirBufferUpdateBatch(buffer);
            batch.queue(0, new Uint8Array([1, 2, 3, 4]));
            buffer.resize(512);
            buffer.resize(256);
            if (appendFreshRange) batch.queue(4, new Uint8Array([5, 6, 7, 8]));
            expect(() => batch.flush()).toThrow(/AIR_BUFFER_RANGE_RESIZED/);
            expect(buffer.uploads).toHaveLength(0);
            expect(batch.pending).toBe(0);
            batch.queue(4, new Uint8Array([5, 6, 7, 8]));
            expect(batch.flush()).toEqual({ queued: 1, calls: 1, bytes: 4 });
            expect(Array.from(buffer.image.subarray(0, 8))).toEqual([170, 170, 170, 170, 5, 6, 7, 8]);
        }
    });

    test('R07: same-size resize remains a no-op for queued writes', () => {
        const buffer = new FakeBuffer(256);
        const batch = new AirBufferUpdateBatch(buffer);
        batch.queue(0, new Uint8Array([1, 2, 3, 4]));
        buffer.resize(256);
        expect(batch.flush()).toEqual({ queued: 1, calls: 1, bytes: 4 });
    });

    test('R07: out-of-bounds and invalid ranges are rejected at queue time', () => {
        const batch = new AirBufferUpdateBatch(new FakeBuffer(64));
        expect(() => batch.queue(60, new Uint8Array(8))).toThrow(/AIR_BUFFER_RANGE_BOUNDS/);
        expect(() => batch.queue(-1, new Uint8Array(8))).toThrow(/AIR_BUFFER_RANGE_OFFSET/);
        expect(batch.flush()).toEqual({ queued: 0, calls: 0, bytes: 0 });
    });

    test('quantified: 100 scattered instance edits, naive vs merged calls/bytes and merge CPU', () => {
        // Representative dynamic scene: 100 instances x 64 B stride, each edit
        // rewrites one 64 B record; half the edits are adjacent pairs.
        const edits: Array<{ offset: number; data: Uint8Array }> = [];
        for (let i = 0; i < 50; i++) {
            edits.push({ offset: i * 256, data: new Uint8Array(64).fill(1) });
            edits.push({ offset: i * 256 + 64, data: new Uint8Array(64).fill(2) });
        }
        const buffer = new FakeBuffer(50 * 256);
        const batch = new AirBufferUpdateBatch(buffer);
        const samples: number[] = [];
        let result = batch.flush();
        for (let iter = 0; iter < 200; iter++) {
            for (const edit of edits) batch.queue(edit.offset, edit.data);
            const start = performance.now();
            result = batch.flush();
            samples.push(performance.now() - start);
        }
        samples.sort((a, b) => a - b);
        const p50 = samples[Math.floor(samples.length * 0.5)];
        const p95 = samples[Math.floor(samples.length * 0.95)];
        // Naive path: 100 update calls / 6400 B. Merged: 50 calls / same bytes.
        expect(result).toEqual({ queued: 100, calls: 50, bytes: 6400 });
        console.log(
            `D10-02 merge+flush 100 ranges: calls 100->50 bytes 6400->6400 cpu p50=${p50.toFixed(3)}ms p95=${p95.toFixed(3)}ms (headless)`,
        );
    });
});
