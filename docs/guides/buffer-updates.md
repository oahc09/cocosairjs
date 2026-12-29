# Dynamic buffer updates

`Buffer.update(buffer, size, offset)` writes `size` bytes at destination byte
`offset` (default `0`, the original whole-buffer behaviour). Use it when only
part of a dynamic buffer changed — one instance record, a particle range, a
soft-body vertex span — instead of re-uploading the whole buffer:

```ts
buffer.update(recordBytes, recordBytes.byteLength, index * RECORD_BYTES);
```

Offsets and sizes are always bytes, never element counts; typed-array subviews
keep their `byteOffset`. On WebGPU the offset and size must satisfy the
backend's 4-byte alignment (the command layer rejects misaligned ranges).

## Batching many small edits

`AirBufferUpdateBatch` is the explicit batching boundary: queue ranges during
the frame, `flush()` once before drawing. Overlapping and adjacent ranges
merge into the fewest equivalent uploads; queued data is snapshotted, and a
batch queued before a size change on an engine GFX buffer is rejected at
flush, even when the buffer has returned to the original size. A custom
adapter without `sizeRevision` only gets the final-size check: call
`clear()` before resizing and requeue from the new storage. If bridging
gaps, refresh the supplied CPU shadow after a resize before reusing it.

```ts
import { AirBufferUpdateBatch } from 'cocosair.js';

const batch = new AirBufferUpdateBatch(buffer);
batch.queue(offsetA, bytesA).queue(offsetB, bytesB);
const { queued, calls, bytes } = batch.flush();
```

Sparse ranges are not bridged by default — bridging rewrites gap bytes, so it
requires a gap threshold and a CPU shadow containing the current bytes of
every bridged gap. A complete shadow always suffices; a prefix starting at
offset zero also works when all bridged gaps lie within it. Queued writes
need no shadow coverage of their own. An uncovered bridged gap rejects the
whole flush before any upload:

```ts
const batch = new AirBufferUpdateBatch(buffer, { maxGapBytes: 64, shadow });
```

`flush()` is a visibility boundary: ranges queued after a flush never merge
into uploads issued before it, so update → draw → update stays ordered.
Immediate `Buffer.update` semantics are unchanged for existing callers.

Measured headless (jsdom, merge path only): 100 adjacent 16 B ranges flush as
1 call / 1600 B; 100 scattered 64 B instance edits flush as 50 calls / 6400 B
(same bytes as naive), merge+flush CPU p50 0.103 ms / p95 0.230 ms. GPU and
physical-device upload timing require real hardware and are not claimed here.
