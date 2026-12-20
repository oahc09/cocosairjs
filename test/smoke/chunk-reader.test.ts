import { AirChunkReader, AirChunkReaderError } from '../../src/air/assets/chunk-reader';
import { setFlagsFromString } from 'v8';
import { runInNewContext } from 'vm';
import { setImmediate } from 'timers';

/**
 * D10-06 streaming chunk reader (R18-R20). Synthetic streams are generated
 * in-process by a deterministic PRNG and hashed incrementally; nothing is
 * materialized whole or written to disk. Heap numbers are headless/jsdom
 * retained-heap deltas measured after collection, not
 * device evidence.
 */

const MIB = 1024 * 1024;
const KIB = 1024;

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown): void => {
    unhandled.push(reason);
};

beforeAll(() => {
    process.on('unhandledRejection', onUnhandled);
});

afterAll(async () => {
    // Let any late settlement surface before asserting none was unhandled.
    await new Promise((resolve) => setTimeout(resolve, 20));
    process.removeListener('unhandledRejection', onUnhandled);
    expect(unhandled).toEqual([]);
});

/**
 * Deterministic LCG word stream (inlined state: a per-word closure call
 * dominates the runtime on shared CI CPUs). The byte sequence is independent
 * of chunking, and smaller streams are exact prefixes of larger ones.
 */
const STREAM_SEED = 0x9e3779b9;

/** FNV-1a over 32-bit words (all synthetic sizes/chunks are multiples of 4). */
function hashWords(hash: number, bytes: Uint8Array): number {
    const words = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
    let h = hash;
    for (let i = 0; i < words.length; i++) {
        h ^= words[i];
        h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
}

function expectedHashes(sizesMiB: number[]): Map<number, number> {
    // One pass to the largest size, recording the hash at each boundary.
    let state = STREAM_SEED >>> 0;
    const boundaries = new Map(sizesMiB.map((size) => [(size * MIB) / 4, size]));
    const hashes = new Map<number, number>();
    let h = 0x811c9dc5;
    const totalWords = (Math.max(...sizesMiB) * MIB) / 4;
    for (let i = 1; i <= totalWords; i++) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        h ^= state;
        h = Math.imul(h, 0x01000193);
        const size = boundaries.get(i);
        if (size !== undefined) {
            hashes.set(size, h >>> 0);
        }
    }
    return hashes;
}

async function* syntheticStream(totalBytes: number, chunkBytes: number): AsyncGenerator<Uint8Array> {
    let state = STREAM_SEED >>> 0;
    let remaining = totalBytes;
    while (remaining > 0) {
        const size = Math.min(chunkBytes, remaining);
        const chunk = new Uint8Array(size);
        const words = new Uint32Array(chunk.buffer, 0, size / 4);
        for (let i = 0; i < words.length; i++) {
            state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
            words[i] = state;
        }
        remaining -= size;
        yield chunk;
    }
}

function retainedHeap(): number {
    const usage = process.memoryUsage();
    return usage.heapUsed + usage.arrayBuffers;
}

function getCollector(): () => void {
    const gc = (globalThis as { gc?: () => void }).gc;
    if (gc) return gc;
    setFlagsFromString('--expose_gc');
    try {
        return runInNewContext('gc') as () => void;
    } finally {
        setFlagsFromString('--no-expose_gc');
    }
}

async function collectRetainedHeap(gc: () => void): Promise<number> {
    gc();
    await new Promise<void>((resolve) => setImmediate(resolve));
    gc();
    await new Promise<void>((resolve) => setImmediate(resolve));
    return retainedHeap();
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<AirChunkReaderError> {
    try {
        await promise;
    } catch (error) {
        expect(error).toBeInstanceOf(AirChunkReaderError);
        expect((error as AirChunkReaderError).code).toBe(code);
        return error as AirChunkReaderError;
    }
    throw new Error(`expected rejection with code ${code}`);
}

describe('D10-06 streaming chunk reader', () => {
    test('R18: 20/40/80MiB x 1/16/64KiB chunks hash-identical with bounded queue', async () => {
        const gc = getCollector();
        const peakBySize = new Map<number, number>();
        const heapBySize = new Map<number, number>();
        const expectedBySize = expectedHashes([20, 40, 80]);
        for (const sizeMiB of [20, 40, 80]) {
            const totalBytes = sizeMiB * MIB;
            const expected = expectedBySize.get(sizeMiB) as number;
            for (const chunkKiB of [1, 16, 64]) {
                const heapBefore = await collectRetainedHeap(gc);
                const started = Date.now();
                const reader = new AirChunkReader(syntheticStream(totalBytes, chunkKiB * KIB), {
                    maxTotalBytes: totalBytes,
                });
                let hash = 0x811c9dc5;
                let consumed = 0;
                for (;;) {
                    const bytes = await reader.readBytes(64 * KIB);
                    if (bytes.byteLength === 0) {
                        break;
                    }
                    // A returned array never retains excess backing storage.
                    expect(bytes.buffer.byteLength).toBe(bytes.byteLength);
                    hash = hashWords(hash, bytes);
                    consumed += bytes.byteLength;
                }
                const elapsedMs = Date.now() - started;
                const heapDelta = (await collectRetainedHeap(gc)) - heapBefore;
                const stats = reader.stats;
                // eslint-disable-next-line no-console
                console.log(
                    `R18 size=${sizeMiB}MiB chunk=${chunkKiB}KiB ms=${elapsedMs} ` +
                        `peakQueued=${stats.peakQueuedBytes}B heapDelta=${heapDelta}B gc=${Boolean(gc)}`,
                );
                expect(consumed).toBe(totalBytes);
                expect(hash).toBe(expected);
                expect(stats.state).toBe('ended');
                expect(stats.queuedBytes).toBe(0);
                expect(stats.totalReceivedBytes).toBe(totalBytes);
                expect(stats.totalConsumedBytes).toBe(totalBytes);
                // Pull-based: peak queue is one incoming chunk, independent of total size.
                expect(stats.peakQueuedBytes).toBeLessThanOrEqual(chunkKiB * KIB);
                peakBySize.set(sizeMiB, Math.max(peakBySize.get(sizeMiB) ?? 0, stats.peakQueuedBytes));
                heapBySize.set(sizeMiB, Math.max(heapBySize.get(sizeMiB) ?? 0, heapDelta));
            }
        }
        const peakRatio = (peakBySize.get(80) as number) / (peakBySize.get(20) as number);
        const heapRatio =
            (heapBySize.get(20) as number) > 0
                ? (heapBySize.get(80) as number) / (heapBySize.get(20) as number)
                : Number.NaN;
        // eslint-disable-next-line no-console
        console.log(
            `R18 scale-up 20->80MiB peakQueuedRatio=${peakRatio.toFixed(3)} ` +
                `retainedHeapDeltaRatio=${Number.isNaN(heapRatio) ? 'n/a (non-positive baseline)' : heapRatio.toFixed(3)} ` +
                `heapDeltas=${[20, 40, 80].map((s) => `${s}MiB:${heapBySize.get(s)}B`).join(' ')}`,
        );
        // Plan criterion: 2x input => <=2.5x peak increment; here 4x input, peak is flat.
        expect(peakRatio).toBeLessThanOrEqual(2.5);
        // Retained heap must not grow with the payload after collection.
        expect(heapBySize.get(80) as number).toBeLessThan(32 * MIB);
    }, 240000);

    test('R19: cross-chunk header/file, skip, empty file, zero-copy ownership', async () => {
        // Header (magic + u32 length) and payload split at awkward boundaries.
        const payload = new Uint8Array([10, 20, 30, 40, 50, 60, 70]);
        const whole = new Uint8Array(8 + payload.byteLength + 3);
        whole.set([0x50, 0x41, 0x43, 0x4b], 0); // "PACK" (test fixture only, no format defined)
        new DataView(whole.buffer).setUint32(4, payload.byteLength, true);
        whole.set(payload, 8);
        whole.set([0xaa, 0xbb, 0xcc], 8 + payload.byteLength);
        const chunks = [whole.subarray(0, 1), whole.subarray(1, 6), whole.subarray(6, 9), whole.subarray(9)];
        // Views into a larger backing buffer must be copied, never retained.
        const reader = new AirChunkReader(chunks);
        const header = await reader.readExact(8);
        expect(Array.from(header.subarray(0, 4))).toEqual([0x50, 0x41, 0x43, 0x4b]);
        expect(new DataView(header.buffer, header.byteOffset).getUint32(4, true)).toBe(payload.byteLength);
        expect(header.buffer.byteLength).toBe(8);
        const body = await reader.readExact(payload.byteLength);
        expect(Array.from(body)).toEqual(Array.from(payload));
        expect(body.buffer.byteLength).toBe(payload.byteLength);
        expect(await reader.skip(3)).toBe(3);
        expect((await reader.readBytes(16)).byteLength).toBe(0);
        expect(reader.stats.state).toBe('ended');
        expect(reader.stats.queuedBytes).toBe(0);

        // Zero-copy only for one whole exactly-backed chunk.
        const exact = new Uint8Array([1, 2, 3, 4]);
        const zeroCopyReader = new AirChunkReader([exact, new Uint8Array([5, 6, 7, 8, 9])]);
        const wholeChunk = await zeroCopyReader.readBytes(4);
        expect(wholeChunk.buffer).toBe(exact.buffer);
        const partial = await zeroCopyReader.readBytes(2);
        expect(Array.from(partial)).toEqual([5, 6]);
        expect(partial.buffer.byteLength).toBe(2); // copied: no excess backing retained
        const rest = await zeroCopyReader.readExact(3);
        expect(Array.from(rest)).toEqual([7, 8, 9]);
        expect(rest.buffer.byteLength).toBe(3);

        // Empty file: EOF is not truncation for readBytes/readExact(0)/skip(0).
        const empty = new AirChunkReader((async function* (): AsyncGenerator<Uint8Array> {})());
        expect((await empty.readBytes(8)).byteLength).toBe(0);
        expect((await empty.readExact(0)).byteLength).toBe(0);
        expect(await empty.skip(0)).toBe(0);
        await expectCode(empty.readExact(1), 'TRUNCATED');
        await expectCode(empty.skip(1), 'TRUNCATED');

        // Empty chunks are skipped; concurrent reads serialize in call order.
        const concurrent = new AirChunkReader([
            new Uint8Array(0),
            new Uint8Array([1, 2]),
            new Uint8Array(0),
            new Uint8Array([3, 4, 5]),
        ]);
        const [first, second] = await Promise.all([concurrent.readExact(3), concurrent.readExact(2)]);
        expect(Array.from(first)).toEqual([1, 2, 3]);
        expect(Array.from(second)).toEqual([4, 5]);

        // Limits: oversized chunk, total size and read size are hard caps.
        let returned = 0;
        const oversized = new AirChunkReader(
            {
                next: () => Promise.resolve({ done: false, value: new Uint8Array(2048) }),
                return: () => {
                    returned++;
                    return Promise.resolve();
                },
            },
            { maxQueuedBytes: 1024, maxChunkBytes: 1024 },
        );
        await expectCode(oversized.readBytes(16), 'LIMIT_EXCEEDED');
        expect(oversized.stats.queuedBytes).toBe(0);
        expect(returned).toBe(1);

        const capped = new AirChunkReader([new Uint8Array(600), new Uint8Array(600)], { maxTotalBytes: 1000 });
        expect((await capped.readBytes(600)).byteLength).toBe(600);
        await expectCode(capped.readBytes(600), 'LIMIT_EXCEEDED');
        expect(capped.stats.queuedBytes).toBe(0);

        const readCapped = new AirChunkReader([new Uint8Array([1])], { maxReadBytes: 4 });
        await expectCode(readCapped.readExact(5), 'INVALID_ARGUMENT');
        expect(Array.from(await readCapped.readExact(1))).toEqual([1]); // invalid request does not kill the reader
        expect(() => new AirChunkReader([], { maxChunkBytes: 2048, maxQueuedBytes: 1024 })).toThrow(
            AirChunkReaderError,
        );
    });

    test('R20: truncation/failure/abort/close release, publish nothing, retry succeeds', async () => {
        // Truncation mid-file: no partial result is published.
        let published: Uint8Array | null = null;
        const truncated = new AirChunkReader([new Uint8Array([1, 2, 3]), new Uint8Array([4, 5])]);
        await truncated
            .readExact(8)
            .then((bytes) => {
                published = bytes;
            })
            .catch((error: AirChunkReaderError) => {
                expect(error.code).toBe('TRUNCATED');
            });
        expect(published).toBeNull();
        expect(truncated.stats.queuedBytes).toBe(0);
        expect(truncated.stats.state).toBe('ended');

        // Source failure mid-read: wrapped with cause, queue released, source
        // returned; a fresh reader over a repaired source retries cleanly.
        const boom = new Error('network reset');
        let failReturned = 0;
        let attempt = 0;
        const makeReader = (): AirChunkReader => {
            attempt++;
            if (attempt === 1) {
                let calls = 0;
                return new AirChunkReader({
                    next: () => {
                        calls++;
                        return calls === 1
                            ? Promise.resolve({ done: false, value: new Uint8Array([9, 9, 9]) })
                            : Promise.reject(boom);
                    },
                    return: () => {
                        failReturned++;
                        return Promise.resolve();
                    },
                });
            }
            return new AirChunkReader([new Uint8Array([9, 9, 9, 9])]);
        };
        const failing = makeReader();
        const failure = await expectCode(failing.readExact(4), 'SOURCE_FAILED');
        expect(failure.cause).toBe(boom);
        expect(failing.stats.queuedBytes).toBe(0);
        expect(failing.stats.state).toBe('failed');
        expect(failReturned).toBe(1);
        await expectCode(failing.readBytes(1), 'SOURCE_FAILED'); // terminal, no silent resume
        expect(Array.from(await makeReader().readExact(4))).toEqual([9, 9, 9, 9]);

        // Abort during a hanging pull: read rejects promptly, source is
        // returned, and its late rejection is observed (see afterAll).
        const controller = new AbortController();
        let abortReturned = 0;
        let rejectLate: ((error: Error) => void) | null = null;
        const hanging = new AirChunkReader(
            {
                next: () =>
                    new Promise<IteratorResult<Uint8Array>>((_resolve, reject) => {
                        rejectLate = reject;
                    }),
                return: () => {
                    abortReturned++;
                    return Promise.resolve();
                },
            },
            { signal: controller.signal },
        );
        const pending = hanging.readExact(4);
        await new Promise((resolve) => setTimeout(resolve, 0)); // let the pull reach the source
        controller.abort();
        await expectCode(pending, 'ABORTED');
        expect(hanging.stats.queuedBytes).toBe(0);
        expect(hanging.stats.state).toBe('aborted');
        expect(abortReturned).toBe(1);
        (rejectLate as unknown as (error: Error) => void)(new Error('late source failure'));
        await expectCode(hanging.readBytes(1), 'ABORTED');

        // Pre-aborted signal and abort between reads.
        const preAborted = new AbortController();
        preAborted.abort();
        await expectCode(
            new AirChunkReader([new Uint8Array([1])], { signal: preAborted.signal }).readBytes(1),
            'ABORTED',
        );
        const between = new AbortController();
        const betweenReader = new AirChunkReader([new Uint8Array([1, 2]), new Uint8Array([3, 4])], {
            signal: between.signal,
        });
        expect(Array.from(await betweenReader.readExact(2))).toEqual([1, 2]);
        between.abort();
        await expectCode(betweenReader.readExact(2), 'ABORTED');
        expect(betweenReader.stats.queuedBytes).toBe(0);

        // Close during a hanging pull, then idempotent close.
        let closeReturned = 0;
        const closing = new AirChunkReader({
            next: () => new Promise<IteratorResult<Uint8Array>>(() => undefined),
            return: () => {
                closeReturned++;
                return Promise.resolve();
            },
        });
        const closePending = closing.readBytes(4);
        await new Promise((resolve) => setTimeout(resolve, 0));
        await closing.close();
        await expectCode(closePending, 'CLOSED');
        await closing.close();
        expect(closeReturned).toBe(1);
        expect(closing.stats.state).toBe('closed');

        // ReadableStream adapter: cancel + releaseLock on abort, bytes intact otherwise.
        let cancelled = 0;
        let released = 0;
        const fakeStream = {
            getReader: () => {
                let calls = 0;
                return {
                    read: () => {
                        calls++;
                        return calls === 1
                            ? Promise.resolve({ done: false, value: new Uint8Array([7, 8]) })
                            : new Promise<{ done: boolean; value?: Uint8Array }>(() => undefined);
                    },
                    cancel: () => {
                        cancelled++;
                        return Promise.resolve();
                    },
                    releaseLock: () => {
                        released++;
                    },
                };
            },
        };
        const streamController = new AbortController();
        const streamReader = AirChunkReader.fromReadableStream(fakeStream, { signal: streamController.signal });
        expect(Array.from(await streamReader.readExact(2))).toEqual([7, 8]);
        const streamPending = streamReader.readBytes(2);
        streamController.abort();
        await expectCode(streamPending, 'ABORTED');
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(cancelled).toBe(1);
        expect(released).toBe(1);
    });
});
