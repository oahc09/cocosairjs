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
 * D10-02 dynamic buffer update ranges.
 *
 * The GFX command layer always accepted a destination byte offset, but
 * `Buffer.update` hard-coded 0, so partial uploads either re-uploaded the
 * whole buffer or bypassed the public API (instance-batch did the latter).
 * `Buffer.update(buffer, size, offset)` now exposes the offset; this helper
 * adds the explicit batching boundary on top: queue byte ranges during a
 * frame, then `flush()` merges overlapping/adjacent ranges into the fewest
 * equivalent uploads. Sparse ranges are only merged across a gap when the
 * caller supplies a complete CPU shadow of the buffer (so gap bytes are
 * rewritten with their current values, never invented) and the gap is within
 * `maxGapBytes`. Queued data is snapshotted at queue time, so later mutation
 * of the source view cannot change a pending upload. Nothing is uploaded
 * until `flush()` — the immediate `Buffer.update` semantics are unchanged.
 */

export interface AirBufferUpdateRange {
    /** Destination byte offset within the buffer. */
    offset: number;
    /** Bytes to write at `offset`. */
    data: Uint8Array;
}

export interface AirBufferUpdateMergeOptions {
    /**
     * Largest gap (bytes) that may be bridged when merging sparse ranges.
     * Bridging requires `shadow`; without a shadow only overlapping or
     * exactly adjacent ranges merge. Default 0 (never bridge).
     */
    maxGapBytes?: number;
    /** Complete CPU shadow of the destination buffer, used for gap bytes. */
    shadow?: Uint8Array;
}

function checkRange(range: AirBufferUpdateRange): void {
    if (!Number.isSafeInteger(range.offset) || range.offset < 0) {
        throw new RangeError(`AIR_BUFFER_RANGE_OFFSET ${range.offset}`);
    }
    if (!(range.data instanceof Uint8Array)) {
        throw new TypeError('AIR_BUFFER_RANGE_DATA');
    }
}

/**
 * Merge update ranges into the fewest equivalent uploads. Overlapping bytes
 * resolve in input order (later ranges win). Returned data is freshly
 * allocated; inputs are not retained.
 */
export function mergeAirBufferUpdateRanges(
    ranges: readonly AirBufferUpdateRange[],
    options: AirBufferUpdateMergeOptions = {},
): AirBufferUpdateRange[] {
    const maxGap = options.maxGapBytes ?? 0;
    if (!Number.isSafeInteger(maxGap) || maxGap < 0) throw new RangeError(`AIR_BUFFER_RANGE_GAP ${maxGap}`);
    const sorted = ranges
        .filter((range) => {
            checkRange(range);
            return range.data.byteLength > 0;
        })
        .map((range, index) => ({ range, index }))
        .sort((a, b) => a.range.offset - b.range.offset || a.index - b.index);
    // Group by span first (sorted order), then replay each group in input
    // order so overlapping bytes resolve later-wins as queued.
    const groups: Array<{ start: number; end: number; members: typeof sorted }> = [];
    for (const entry of sorted) {
        const { range } = entry;
        const last = groups[groups.length - 1];
        const gap = last ? range.offset - last.end : Infinity;
        const bridgeable = gap <= 0 || (gap <= maxGap && !!options.shadow);
        if (!last || !bridgeable) {
            groups.push({ start: range.offset, end: range.offset + range.data.byteLength, members: [entry] });
        } else {
            last.end = Math.max(last.end, range.offset + range.data.byteLength);
            last.members.push(entry);
        }
    }
    const merged: AirBufferUpdateRange[] = groups.map((group) => {
        const data = new Uint8Array(group.end - group.start);
        if (options.shadow && group.end > options.shadow.byteLength) {
            // Only gap bytes come from the shadow; a shadow shorter than the
            // span is fine as long as queued ranges cover the tail.
            const covered = group.members.some(
                ({ range }) => range.offset <= options.shadow!.byteLength
                    && range.offset + range.data.byteLength >= group.end,
            );
            if (!covered) throw new RangeError('AIR_BUFFER_RANGE_SHADOW');
        }
        if (options.shadow) {
            data.set(options.shadow.subarray(group.start, Math.min(group.end, options.shadow.byteLength)));
        }
        for (const { range } of [...group.members].sort((a, b) => a.index - b.index)) {
            data.set(range.data, range.offset - group.start);
        }
        return { offset: group.start, data };
    });
    return merged;
}

/** Minimal structural view of a GFX buffer this batcher can flush into. */
export interface AirUpdatableBuffer {
    readonly size: number;
    /** If provided, changes on every byte-size transition. Native GFX buffers expose it. */
    readonly sizeRevision?: number;
    update(buffer: Uint8Array, size?: number, offset?: number): void;
}

export interface AirBufferUpdateFlushResult {
    /** Ranges queued since the previous flush. */
    queued: number;
    /** Actual `Buffer.update` calls issued after merging. */
    calls: number;
    /** Total bytes uploaded (including bridged gap bytes, if any). */
    bytes: number;
}

/**
 * Explicit batching boundary for dynamic buffer uploads. One batcher per
 * buffer; `flush()` is the visibility boundary — ranges queued after a flush
 * are never merged into uploads issued before it.
 */
export class AirBufferUpdateBatch {
    private readonly _buffer: AirUpdatableBuffer;
    private readonly _options: AirBufferUpdateMergeOptions;
    private _pending: AirBufferUpdateRange[] = [];
    private _queuedSize: number;
    private _queuedSizeRevision: number | undefined;

    constructor(buffer: AirUpdatableBuffer, options: AirBufferUpdateMergeOptions = {}) {
        this._buffer = buffer;
        this._options = options;
        this._queuedSize = buffer.size;
        this._queuedSizeRevision = buffer.sizeRevision;
    }

    get pending(): number {
        return this._pending.length;
    }

    /** Queue a byte range; `data` is snapshotted. Views keep their byteOffset semantics. */
    queue(offset: number, data: ArrayBufferView | ArrayBuffer): this {
        const bytes = ArrayBuffer.isView(data)
            ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
            : new Uint8Array(data);
        const range = { offset, data: bytes.slice() };
        checkRange(range);
        if (this._pending.length === 0) {
            this._queuedSize = this._buffer.size;
            this._queuedSizeRevision = this._buffer.sizeRevision;
        }
        if (offset + range.data.byteLength > this._buffer.size) {
            throw new RangeError(
                `AIR_BUFFER_RANGE_BOUNDS offset=${offset} bytes=${range.data.byteLength} size=${this._buffer.size}`,
            );
        }
        this._pending.push(range);
        return this;
    }

    clear(): void {
        this._pending.length = 0;
    }

    /**
     * Merge and upload all queued ranges. Throws without issuing any upload
     * on a size or size-revision change since the first queued range. A
     * structural adapter without a size revision must clear before resizing.
     */
    flush(): AirBufferUpdateFlushResult {
        const queued = this._pending.length;
        if (queued === 0) return { queued: 0, calls: 0, bytes: 0 };
        if (this._buffer.size !== this._queuedSize || this._buffer.sizeRevision !== this._queuedSizeRevision) {
            this._pending.length = 0;
            throw new RangeError(
                `AIR_BUFFER_RANGE_RESIZED queuedSize=${this._queuedSize} size=${this._buffer.size}`,
            );
        }
        const merged = mergeAirBufferUpdateRanges(this._pending, this._options);
        this._pending.length = 0;
        let bytes = 0;
        for (const range of merged) {
            this._buffer.update(range.data, range.data.byteLength, range.offset);
            bytes += range.data.byteLength;
        }
        return { queued, calls: merged.length, bytes };
    }
}
