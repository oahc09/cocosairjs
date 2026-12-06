'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const [run, previous] = process.argv.slice(2);
assert(run, 'Usage: node e12-frame-spikes.cjs <native run parent> [unpaired prior sample]');
const read = (file) => JSON.parse(fs.readFileSync(file));
const cadence = read(path.join(run, 'cadence-verdict.json'));
const period = cadence.displayPeriodMs;
const receipt = read(path.join(run, 'native-current', 'receipt.json'));
assert(receipt.completed && receipt.tracks.length === 2);

const samples = receipt.tracks.flatMap(({ mode, repeats }) =>
    repeats.map((_, index) => {
        const raw = read(path.join(run, 'native-current', `${mode}-${index}.json`));
        assert.equal(raw.frames.length, 600);
        for (const [i, row] of raw.frames.entries()) {
            assert.equal(row.frameId, raw.frames[0].frameId + i);
            assert.equal(raw.intervals[i], row.intervalMs);
            assert.equal(raw.cpu[i], row.cpuSubmitMs);
            assert(row.drawBeginMs >= row.updateBeginMs && row.drawEndMs >= row.drawBeginMs);
            assert(Math.abs(row.intervalMs - (row.idleBeforeUpdateMs + row.drawEndMs - row.updateBeginMs)) < 0.001);
            if (row.gpuStatus === 'ready') {
                assert(Number.isFinite(row.gpuElapsedMs) && row.gpuElapsedMs >= 0);
                assert(row.gpuResolvedAtFrameId >= row.frameId);
            } else {
                assert.equal(row.gpuElapsedMs, null);
            }
        }
        assert.deepEqual(
            raw.gpu,
            raw.frames.filter((row) => row.gpuStatus === 'ready').map((row) => row.gpuElapsedMs),
        );
        const rows = raw.frames.map((row, i) => ({
            ...row,
            phase: mode === 'temporal' ? row.poseIndex % 16 : null,
            updateToDrawMs: row.drawBeginMs - row.updateBeginMs,
            previousGpuElapsedMs: raw.frames[i - 1]?.gpuElapsedMs ?? null,
            intervalSpike: row.intervalMs > 25,
            gpuOverPeriod: row.gpuElapsedMs > period,
        }));
        return {
            mode,
            index,
            matchedGpu: rows.filter((row) => row.gpuStatus === 'ready').length,
            disjoint: raw.disjoint,
            spikes: rows.filter((row) => row.intervalSpike || row.gpuOverPeriod),
            maxInterval: rows.reduce((max, row) => (row.intervalMs > max.intervalMs ? row : max)),
            maxGpu: rows.reduce((max, row) => (row.gpuElapsedMs > max.gpuElapsedMs ? row : max)),
        };
    }),
);

let priorOrdinal = null;
if (previous) {
    const raw = read(previous);
    // The old collector begins querying one draw before its first interval.
    // A complete FIFO accounting with no disjoints proves no skipped query.
    assert(raw.querySupported && raw.disjoint === 0);
    assert.equal(raw.gpu.length + raw.unread, raw.intervals.length + 1);
    priorOrdinal = raw.intervals
        .map((intervalMs, index) => ({
            index,
            intervalMs,
            cpuSubmitMs: raw.cpu[index],
            previousGpuElapsedMs: raw.gpu[index] ?? null,
            gpuElapsedMs: raw.gpu[index + 1] ?? null,
        }))
        .filter((row) => row.intervalMs > 25 || row.gpuElapsedMs > period);
}

fs.writeFileSync(
    path.join(run, 'paired-spikes.json'),
    JSON.stringify({ period, intervalSpikeMs: 25, samples, priorOrdinal }, null, 2) + '\n',
    { flag: 'wx' },
);
