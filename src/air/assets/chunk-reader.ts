/*
 Copyright (c) 2026-2027 oahc09@gmail.com

 Permission is hereby granted, free of charge, to any person obtaining a copy
 of this software and associated documentation files (the "Software"), to deal
 in the Software without restriction, including without limitation the rights
 to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 copies of the Software, and to permit persons to whom the Software is
 furnished to do so, subject to the following conditions:

 The above copyright notice and this permission notice shall be included in
 all copies or substantial portions of the Software.

 THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 THE SOFTWARE.
*/
/**
 * Cocos AIR — bounded streaming chunk reader (D10-06).
 *
 * Pull-based reader over an async/sync chunk source (or a fetch
 * `ReadableStream` via {@link AirChunkReader.fromReadableStream}). It exists so
 * a future archive/pack/streaming-download consumer can parse headers and file
 * bodies across chunk boundaries without ever accumulating the whole payload:
 *
 *  - No background pump: the source is pulled only when a read/skip needs
 *    bytes, so a fast producer cannot run ahead of the consumer. Queued bytes
 *    are hard-capped (`maxQueuedBytes` / `maxQueuedChunks`) and consumed
 *    chunks are released immediately (queue + head index, no `shift()`).
 *  - `readExact(n)` / `skip(n)` span chunk boundaries, copying only the bytes
 *    actually requested. `readBytes(n)` is a short read: at most `n` bytes,
 *    possibly less at a chunk boundary, empty only at EOF.
 *  - Zero-copy is returned only when the result is exactly one whole chunk
 *    whose backing `ArrayBuffer` is exactly that chunk; every other result is
 *    an exact-size copy, so a returned array never retains excess backing
 *    storage (`result.buffer.byteLength === result.byteLength` always).
 *  - Truncation, source failure, limit violation, abort and close release the
 *    queue and cancel/return the source, and never publish a partial result:
 *    a failed `readExact` returns nothing. Bytes already returned by earlier
 *    successful reads cannot be unread; retry means a fresh reader/source.
 *
 * This module defines no archive/pack format and adds no dependency. It is
 * deliberately not wired into glTF/Spark loading yet; see
 * `docs/guides/streaming-chunk-reader.md` for the applicability audit.
 */

export type AirChunkReaderState = 'open' | 'ended' | 'closed' | 'aborted' | 'failed';

export type AirChunkReaderErrorCode =
    | 'TRUNCATED'
    | 'ABORTED'
    | 'CLOSED'
    | 'SOURCE_FAILED'
    | 'LIMIT_EXCEEDED'
    | 'INVALID_ARGUMENT';

export class AirChunkReaderError extends Error {
    public readonly code: AirChunkReaderErrorCode;
    public readonly cause?: unknown;

    constructor(code: AirChunkReaderErrorCode, message: string, cause?: unknown) {
        super(message);
        this.name = 'AirChunkReaderError';
        this.code = code;
        if (cause !== undefined) {
            this.cause = cause;
        }
        Object.setPrototypeOf(this, AirChunkReaderError.prototype);
    }
}

/** Minimal structural chunk iterator; an async generator satisfies this. */
export interface AirChunkIterator {
    next(): Promise<IteratorResult<Uint8Array>>;
    return?(value?: unknown): Promise<unknown> | unknown;
}

/** Minimal structural shape of a web `ReadableStream<Uint8Array>` (fetch body). */
export interface AirReadableStreamLike {
    getReader(): {
        read(): Promise<{ done: boolean; value?: Uint8Array }>;
        cancel(reason?: unknown): Promise<void>;
        releaseLock(): void;
    };
}

/**
 * An async generator satisfies `AirChunkIterator`; a plain async-iterable
 * object is also accepted at runtime (the repo lib predates
 * `es2018.asynciterable`, so it has no static name here).
 */
export type AirChunkSource = AirChunkIterator | Iterable<Uint8Array>;

export interface AirChunkReaderOptions {
    /** Cancels the reader: queue released, source returned/cancelled, pending and future reads reject `ABORTED`. */
    signal?: AbortSignal;
    /** Hard cap on unconsumed queued bytes. Default 1 MiB. A single chunk larger than this is rejected. */
    maxQueuedBytes?: number;
    /** Hard cap on unconsumed queued chunks. Default 1024. */
    maxQueuedChunks?: number;
    /** Hard cap on one incoming chunk. Default 1 MiB; must not exceed `maxQueuedBytes`. */
    maxChunkBytes?: number;
    /** Hard cap on one `readExact`/`readBytes` request (bounds the result allocation). Default 16 MiB. */
    maxReadBytes?: number;
    /** Optional cap on total bytes pulled from the source (e.g. declared file size). Default unbounded. */
    maxTotalBytes?: number;
    /** Optional cap on total chunks pulled from the source (empty chunks count). Default unbounded. */
    maxChunks?: number;
}

export interface AirChunkReaderStats {
    state: AirChunkReaderState;
    queuedBytes: number;
    queuedChunks: number;
    peakQueuedBytes: number;
    totalReceivedBytes: number;
    totalConsumedBytes: number;
    chunksReceived: number;
}

const DEFAULT_MAX_QUEUED_BYTES = 1024 * 1024;
const DEFAULT_MAX_QUEUED_CHUNKS = 1024;
const DEFAULT_MAX_CHUNK_BYTES = 1024 * 1024;
const DEFAULT_MAX_READ_BYTES = 16 * 1024 * 1024;
const COMPACT_HEAD_INDEX = 64;

function invalid(message: string): AirChunkReaderError {
    return new AirChunkReaderError('INVALID_ARGUMENT', message);
}

function checkLimit(name: string, value: number, allowInfinity: boolean): number {
    if (allowInfinity && value === Infinity) {
        return value;
    }
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw invalid(`${name} must be a positive safe integer${allowInfinity ? ' or Infinity' : ''}, got ${value}`);
    }
    return value;
}

function checkCount(name: string, value: number): number {
    if (!Number.isSafeInteger(value) || value < 0) {
        throw invalid(`${name} must be a non-negative safe integer, got ${value}`);
    }
    return value;
}

interface NormalizedSource {
    next(): Promise<IteratorResult<Uint8Array>>;
    return?: () => Promise<unknown> | unknown;
}

function normalizeSource(source: AirChunkSource): NormalizedSource {
    if (!source || (typeof source !== 'object' && typeof source !== 'function')) {
        throw invalid('chunk source must be an iterator, iterable or async iterable of Uint8Array');
    }
    const candidate = source as AirChunkIterator & Iterable<Uint8Array>;
    if (typeof candidate.next === 'function') {
        return candidate;
    }
    const asyncIteratorKey = (Symbol as unknown as { asyncIterator?: symbol }).asyncIterator;
    const asyncIterator =
        asyncIteratorKey !== undefined
            ? (candidate as unknown as Record<symbol, unknown>)[asyncIteratorKey]
            : undefined;
    if (typeof asyncIterator === 'function') {
        const iterator = (asyncIterator as () => AirChunkIterator).call(candidate);
        if (!iterator || typeof iterator.next !== 'function') {
            throw invalid('async iterable did not produce an iterator with next()');
        }
        return iterator;
    }
    const syncIterator = (candidate as Iterable<Uint8Array>)[Symbol.iterator];
    if (typeof syncIterator === 'function') {
        const iterator = syncIterator.call(candidate) as Iterator<Uint8Array>;
        if (!iterator || typeof iterator.next !== 'function') {
            throw invalid('iterable did not produce an iterator with next()');
        }
        return {
            next: (): Promise<IteratorResult<Uint8Array>> => {
                try {
                    return Promise.resolve(iterator.next());
                } catch (error) {
                    return Promise.reject(error);
                }
            },
            return: (): unknown => iterator.return?.(),
        };
    }
    throw invalid('chunk source must be an iterator, iterable or async iterable of Uint8Array');
}

function asUint8Array(value: unknown): Uint8Array {
    if (value instanceof Uint8Array) {
        return value;
    }
    if (value instanceof ArrayBuffer) {
        return new Uint8Array(value);
    }
    if (ArrayBuffer.isView(value)) {
        return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    throw new AirChunkReaderError('SOURCE_FAILED', `chunk source yielded a non-binary chunk: ${typeof value}`);
}

export class AirChunkReader {
    private readonly _source: NormalizedSource;
    private readonly _signal?: AbortSignal;
    private readonly _maxQueuedBytes: number;
    private readonly _maxQueuedChunks: number;
    private readonly _maxChunkBytes: number;
    private readonly _maxReadBytes: number;
    private readonly _maxTotalBytes: number;
    private readonly _maxChunks: number;

    private _state: AirChunkReaderState = 'open';
    private _terminalError: AirChunkReaderError | null = null;
    private _queue: (Uint8Array | undefined)[] = [];
    private _headIndex = 0;
    private _headOffset = 0;
    private _queuedBytes = 0;
    private _peakQueuedBytes = 0;
    private _totalReceivedBytes = 0;
    private _totalConsumedBytes = 0;
    private _chunksReceived = 0;
    private _sourceReturned = false;
    private _tail: Promise<void> = Promise.resolve();
    private _pullReject: ((error: AirChunkReaderError) => void) | null = null;
    private readonly _onAbort: () => void;

    constructor(source: AirChunkSource, options: AirChunkReaderOptions = {}) {
        this._maxQueuedBytes = checkLimit(
            'maxQueuedBytes',
            options.maxQueuedBytes ?? DEFAULT_MAX_QUEUED_BYTES,
            false,
        );
        this._maxQueuedChunks = checkLimit(
            'maxQueuedChunks',
            options.maxQueuedChunks ?? DEFAULT_MAX_QUEUED_CHUNKS,
            false,
        );
        this._maxChunkBytes = checkLimit('maxChunkBytes', options.maxChunkBytes ?? DEFAULT_MAX_CHUNK_BYTES, false);
        this._maxReadBytes = checkLimit('maxReadBytes', options.maxReadBytes ?? DEFAULT_MAX_READ_BYTES, false);
        this._maxTotalBytes = checkLimit('maxTotalBytes', options.maxTotalBytes ?? Infinity, true);
        this._maxChunks = checkLimit('maxChunks', options.maxChunks ?? Infinity, true);
        if (this._maxChunkBytes > this._maxQueuedBytes) {
            throw invalid(
                `maxChunkBytes (${this._maxChunkBytes}) must not exceed maxQueuedBytes (${this._maxQueuedBytes})`,
            );
        }
        this._source = normalizeSource(source);
        this._signal = options.signal;
        this._onAbort = (): void => {
            const reason = (this._signal as AbortSignal & { reason?: unknown })?.reason;
            this._terminate('aborted', new AirChunkReaderError('ABORTED', 'chunk read aborted', reason));
        };
        if (this._signal) {
            if (this._signal.aborted) {
                this._onAbort();
            } else {
                this._signal.addEventListener('abort', this._onAbort, { once: true });
            }
        }
    }

    /** Adapt a fetch `response.body` (or any `ReadableStream<Uint8Array>`-shaped source). */
    public static fromReadableStream(
        stream: AirReadableStreamLike,
        options: AirChunkReaderOptions = {},
    ): AirChunkReader {
        if (!stream || typeof stream.getReader !== 'function') {
            throw invalid('fromReadableStream requires a stream with getReader()');
        }
        const reader = stream.getReader();
        let released = false;
        const release = (): void => {
            if (released) {
                return;
            }
            released = true;
            try {
                reader.releaseLock();
            } catch {
                // Lock already released by the platform; nothing to reclaim.
            }
        };
        return new AirChunkReader(
            {
                next: async (): Promise<IteratorResult<Uint8Array>> => {
                    const { done, value } = await reader.read();
                    if (done) {
                        release();
                        return { done: true, value: undefined as unknown as Uint8Array };
                    }
                    return { done: false, value: value as Uint8Array };
                },
                return: async (): Promise<void> => {
                    try {
                        await reader.cancel();
                    } finally {
                        release();
                    }
                },
            },
            options,
        );
    }

    public get state(): AirChunkReaderState {
        return this._state;
    }

    public get stats(): AirChunkReaderStats {
        return {
            state: this._state,
            queuedBytes: this._queuedBytes,
            queuedChunks: this._queue.length - this._headIndex,
            peakQueuedBytes: this._peakQueuedBytes,
            totalReceivedBytes: this._totalReceivedBytes,
            totalConsumedBytes: this._totalConsumedBytes,
            chunksReceived: this._chunksReceived,
        };
    }

    /**
     * Read exactly `byteLength` bytes, spanning chunk boundaries. Rejects
     * `TRUNCATED` at EOF without publishing the partial bytes. The result is
     * zero-copy only when it is one whole exactly-backed chunk; otherwise it
     * is an exact-size copy.
     */
    public readExact(byteLength: number): Promise<Uint8Array> {
        return this._run(async () => {
            checkCount('readExact byteLength', byteLength);
            if (byteLength > this._maxReadBytes) {
                throw invalid(`readExact(${byteLength}) exceeds maxReadBytes (${this._maxReadBytes})`);
            }
            this._throwIfTerminal();
            if (byteLength === 0) {
                return new Uint8Array(0);
            }
            let out: Uint8Array | null = null;
            let filled = 0;
            while (filled < byteLength) {
                if (this._queuedBytes === 0 && !(await this._pull())) {
                    // EOF: discard the partial copy, publish nothing.
                    throw new AirChunkReaderError(
                        'TRUNCATED',
                        `stream ended after ${filled} of ${byteLength} requested bytes`,
                    );
                }
                const take = Math.min(byteLength - filled, this._headRemaining());
                if (out === null && filled === 0 && take === byteLength) {
                    return this._take(take);
                }
                out ??= new Uint8Array(byteLength);
                this._consumeInto(out, filled, take);
                filled += take;
            }
            return out as Uint8Array;
        });
    }

    /**
     * Short read of at most `byteLength` bytes: may return fewer at a chunk
     * boundary, and returns an empty array only at EOF. Loop until empty to
     * drain a body of unknown length without accumulating it.
     */
    public readBytes(byteLength: number): Promise<Uint8Array> {
        return this._run(async () => {
            checkCount('readBytes byteLength', byteLength);
            if (byteLength > this._maxReadBytes) {
                throw invalid(`readBytes(${byteLength}) exceeds maxReadBytes (${this._maxReadBytes})`);
            }
            this._throwIfTerminal();
            if (byteLength === 0 || this._state === 'ended') {
                return new Uint8Array(0);
            }
            if (this._queuedBytes === 0 && !(await this._pull())) {
                return new Uint8Array(0);
            }
            return this._take(Math.min(byteLength, this._headRemaining()));
        });
    }

    /** Discard exactly `byteLength` bytes without allocating for them. Rejects `TRUNCATED` at EOF. */
    public skip(byteLength: number): Promise<number> {
        return this._run(async () => {
            checkCount('skip byteLength', byteLength);
            this._throwIfTerminal();
            let remaining = byteLength;
            while (remaining > 0) {
                if (this._queuedBytes === 0 && !(await this._pull())) {
                    throw new AirChunkReaderError(
                        'TRUNCATED',
                        `stream ended ${remaining} bytes before skip(${byteLength}) completed`,
                    );
                }
                const take = Math.min(remaining, this._headRemaining());
                this._consumeInto(null, 0, take);
                remaining -= take;
            }
            return byteLength;
        });
    }

    /**
     * Release the queue and cancel/return the source. Idempotent; a pending
     * read rejects `CLOSED`. Resolves once release is initiated — a source
     * whose teardown hangs cannot block close, and its late settlement is
     * observed internally rather than left unhandled.
     */
    public close(): Promise<void> {
        if (this._state === 'open') {
            this._terminate('closed', new AirChunkReaderError('CLOSED', 'chunk reader closed'));
        } else {
            this._releaseQueue();
            this._returnSource();
        }
        return Promise.resolve();
    }

    /** Serialize operations so concurrent callers cannot interleave byte ranges. */
    private _run<T>(operation: () => Promise<T>): Promise<T> {
        const result = this._tail.then(operation, operation);
        this._tail = result.then(
            () => undefined,
            () => undefined,
        );
        return result;
    }

    private _throwIfTerminal(): void {
        if (this._terminalError) {
            throw this._terminalError;
        }
    }

    private _headRemaining(): number {
        const head = this._queue[this._headIndex] as Uint8Array;
        return head.byteLength - this._headOffset;
    }

    /** Pull one non-empty chunk into the bounded queue. Returns false at EOF. */
    private async _pull(): Promise<boolean> {
        for (;;) {
            this._throwIfTerminal();
            if (this._state === 'ended') {
                return false;
            }
            let result: IteratorResult<Uint8Array>;
            // Fresh interrupt per pull: racing a long-lived promise would
            // accumulate a reaction per chunk on it and retain every chunk
            // for the reader's lifetime (measured: ~payload-sized heap).
            const interrupt = new Promise<never>((_resolve, reject) => {
                this._pullReject = reject;
            });
            try {
                // Race the source against abort/close so a hanging source
                // cannot hang the consumer; the late settlement stays
                // observed by this race and its chunk is discarded.
                result = await Promise.race([this._source.next(), interrupt]);
            } catch (error) {
                if (this._terminalError) {
                    throw this._terminalError;
                }
                const failure =
                    error instanceof AirChunkReaderError
                        ? error
                        : new AirChunkReaderError('SOURCE_FAILED', 'chunk source failed', error);
                this._terminate('failed', failure);
                throw failure;
            } finally {
                this._pullReject = null;
            }
            if (this._terminalError) {
                throw this._terminalError;
            }
            if (result.done) {
                this._state = 'ended';
                this._detachSignal();
                return false;
            }
            this._chunksReceived++;
            if (this._chunksReceived > this._maxChunks) {
                throw this._limitExceeded(`chunk count exceeds maxChunks (${this._maxChunks})`);
            }
            let chunk: Uint8Array;
            try {
                chunk = asUint8Array(result.value);
            } catch (error) {
                const failure = error as AirChunkReaderError;
                this._terminate('failed', failure);
                throw failure;
            }
            if (chunk.byteLength === 0) {
                continue;
            }
            if (chunk.byteLength > this._maxChunkBytes) {
                throw this._limitExceeded(
                    `chunk of ${chunk.byteLength} bytes exceeds maxChunkBytes (${this._maxChunkBytes})`,
                );
            }
            if (this._totalReceivedBytes + chunk.byteLength > this._maxTotalBytes) {
                throw this._limitExceeded(
                    `stream exceeds maxTotalBytes (${this._maxTotalBytes}) at ${this._totalReceivedBytes} bytes`,
                );
            }
            if (
                this._queuedBytes + chunk.byteLength > this._maxQueuedBytes ||
                this._queue.length - this._headIndex + 1 > this._maxQueuedChunks
            ) {
                throw this._limitExceeded(
                    `queued bytes would exceed maxQueuedBytes (${this._maxQueuedBytes}) / ` +
                        `maxQueuedChunks (${this._maxQueuedChunks})`,
                );
            }
            this._queue.push(chunk);
            this._queuedBytes += chunk.byteLength;
            this._totalReceivedBytes += chunk.byteLength;
            if (this._queuedBytes > this._peakQueuedBytes) {
                this._peakQueuedBytes = this._queuedBytes;
            }
            return true;
        }
    }

    private _limitExceeded(message: string): AirChunkReaderError {
        const error = new AirChunkReaderError('LIMIT_EXCEEDED', message);
        this._terminate('failed', error);
        return error;
    }

    /**
     * Take exactly `byteLength` queued bytes (caller guarantees availability).
     * Zero-copy only for one whole chunk with exactly-sized backing storage;
     * anything else is copied so the result retains no excess backing.
     */
    private _take(byteLength: number): Uint8Array {
        const head = this._queue[this._headIndex] as Uint8Array;
        if (
            this._headOffset === 0 &&
            byteLength === head.byteLength &&
            head.buffer.byteLength === head.byteLength
        ) {
            this._popHead();
            this._queuedBytes -= byteLength;
            this._totalConsumedBytes += byteLength;
            return head;
        }
        const out = new Uint8Array(byteLength);
        this._consumeInto(out, 0, byteLength);
        return out;
    }

    /** Copy (or, with `out === null`, discard) `byteLength` queued bytes, releasing consumed chunks. */
    private _consumeInto(out: Uint8Array | null, outOffset: number, byteLength: number): void {
        let remaining = byteLength;
        let offset = outOffset;
        while (remaining > 0) {
            const head = this._queue[this._headIndex] as Uint8Array;
            const take = Math.min(remaining, head.byteLength - this._headOffset);
            if (out) {
                out.set(head.subarray(this._headOffset, this._headOffset + take), offset);
                offset += take;
            }
            this._headOffset += take;
            this._queuedBytes -= take;
            this._totalConsumedBytes += take;
            remaining -= take;
            if (this._headOffset === head.byteLength) {
                this._popHead();
            }
        }
    }

    private _popHead(): void {
        // Drop the reference immediately so a consumed chunk is collectable
        // even while later chunks remain queued behind the head index.
        this._queue[this._headIndex] = undefined;
        this._headIndex++;
        this._headOffset = 0;
        if (this._headIndex === this._queue.length) {
            this._queue.length = 0;
            this._headIndex = 0;
        } else if (this._headIndex >= COMPACT_HEAD_INDEX) {
            this._queue = this._queue.slice(this._headIndex);
            this._headIndex = 0;
        }
    }

    private _releaseQueue(): void {
        this._queue.length = 0;
        this._headIndex = 0;
        this._headOffset = 0;
        this._queuedBytes = 0;
    }

    private _detachSignal(): void {
        this._signal?.removeEventListener('abort', this._onAbort);
    }

    private _returnSource(): void {
        if (this._sourceReturned) {
            return;
        }
        this._sourceReturned = true;
        try {
            const returned = this._source.return?.();
            if (returned && typeof (returned as Promise<unknown>).catch === 'function') {
                (returned as Promise<unknown>).catch(() => undefined);
            }
        } catch {
            // Teardown failure must not mask the original terminal error or
            // escape as an unhandled rejection; the queue is already released.
        }
    }

    private _terminate(state: AirChunkReaderState, error: AirChunkReaderError): void {
        if (this._state !== 'open') {
            return;
        }
        this._state = state;
        this._terminalError = error;
        this._releaseQueue();
        this._detachSignal();
        this._pullReject?.(error);
        this._returnSource();
    }
}
