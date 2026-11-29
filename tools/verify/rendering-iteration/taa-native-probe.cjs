'use strict';

const { createHash } = require('node:crypto');
const { readFileSync, writeFileSync } = require('node:fs');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { join, resolve } = require('node:path');
const { chromium, webkit } = require('playwright');
const { verifySourceBinding } = require('../../build/source-binding.cjs');

const motion = ['plain-off', 'plain-taa', 'fence-off', 'fence-taa', 'fence-zero', 'fence-current', 'fence-union'];
const depthCases = {
    off: { mode: 'fence-off' },
    stock: { mode: 'fence-taa', stock: '1' },
    depth: { mode: 'fence-taa' },
    'stable-off': { mode: 'fence-off', stable: '1' },
    'stable-depth': { mode: 'fence-taa', stable: '1' },
    'stable-cut': { mode: 'fence-taa', stable: '1', cut: '1' },
};
const root = resolve(__dirname, '../../..');
const files = {
    '/build/cocosair.module.js': ['text/javascript', join(root, 'build/cocosair.module.js')],
    '/vendor/builtin-source/generated/custom-effects.json': [
        'application/json',
        join(root, 'vendor/builtin-source/generated/custom-effects.json'),
    ],
    '/vendor/builtin-source/generated/custom-layout.bin': [
        'application/octet-stream',
        join(root, 'vendor/builtin-source/generated/custom-layout.bin'),
    ],
    '/motion.mjs': ['text/javascript', join(__dirname, 'taa-motion-page.mjs')],
    '/fixture.mjs': ['text/javascript', join(__dirname, 'taa-native-page.mjs')],
};
const html = `<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">
<div id="GameDiv"><div id="Cocos3dGameContainer"><canvas id="GameCanvas" width="384" height="256"></canvas></div></div>
<script type="module" src="/fixture.mjs"></script>`;

function inspect(track) {
    let badHistory = 0;
    let wrongPreviousMatrix = 0;
    let changedMaterial = 0;
    let readbackErrors = 0;
    const previous = new Map();
    const comparableFrames = track.records.slice(0, 3);
    for (const frame of track.records) {
        readbackErrors += Object.values(frame.pixels).filter((p) => p.error).length;
    }
    // The first three frames use fixed targets and small continuous camera moves.
    // Cut and resize are reported separately and not counted as valid preserved history.
    for (const frame of comparableFrames) {
        for (const draw of frame.captures) {
            const prior = previous.get(draw.name);
            const expectedHistory = prior?.output ?? draw.inputs.inputTexture;
            const expectedMatrix = prior?.current ?? draw.current;
            badHistory += Number(
                !expectedHistory || draw.inputs.taaPrevTexture !== expectedHistory || draw.output === expectedHistory,
            );
            wrongPreviousMatrix += Number(JSON.stringify(draw.atQueue.previous) !== JSON.stringify(expectedMatrix));
            changedMaterial += Number(JSON.stringify(draw.atQueue) !== JSON.stringify(draw.afterFrame));
            previous.set(draw.name, draw);
        }
    }
    return { badHistory, wrongPreviousMatrix, changedMaterial, readbackErrors };
}

function inspectMotion(result) {
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    if (result.errors.length) throw new Error('Incomplete native motion capture');
    for (const name of motion) {
        const track = result.tracks[name];
        if (
            !track ||
            track.transportErrors.length ||
            track.consoleErrors.length ||
            track.extent.join(',') !== '160,96' ||
            track.scanFromX !== 69 ||
            track.scanY !== 48
        )
            throw new Error('Invalid native motion capture: ' + name);
        const frames = track.records;
        const enabled = !name.endsWith('-off');
        if (
            frames.some(
                (r, i) =>
                    r.worldX !== -7 + 8 * i ||
                    r.draws.length !== Number(enabled) ||
                    r.scan.length !== 17 ||
                    !/^[a-f0-9]{64}$/.test(r.rgbaSha256),
            )
        )
            throw new Error('Invalid motion-frame controls: ' + name);
        if (enabled) {
            const [a, b] = frames.map((r) => r.draws[0]);
            for (const [index, draw] of [a, b].entries()) {
                if (
                    !same(draw.params, [
                        0,
                        0,
                        name === 'fence-zero' || (index === 0 && track.seedUsesZeroFeedback) ? 0 : 0.9,
                    ]) ||
                    draw.width !== 160 ||
                    draw.height !== 96 ||
                    !draw.inputs.depthTex
                )
                    throw new Error('TAA was not exercised at the declared feedback and jitter: ' + name);
            }
            if (
                !a.inputs.inputTexture ||
                a.inputs.taaPrevTexture !== a.inputs.inputTexture ||
                !a.output ||
                b.inputs.taaPrevTexture !== a.output ||
                b.output === a.output
            )
                throw new Error('Invalid seed/history binding: ' + name);
        }
    }
    for (const name of ['fence-zero', 'fence-union']) {
        if (
            result.tracks[name].records.some(
                (frame, i) => frame.rgbaSha256 !== result.tracks['fence-off'].records[i].rgbaSha256,
            )
        )
            throw new Error('Full offscreen output does not match the clean control: ' + name);
    }
    const line = (name, i) => result.tracks[name].records[i].scan;
    const p = (name, x, i = 1) => line(name, i)[x - 69][0];
    const clean = line('fence-off', 1);
    const noFence = line('plain-off', 1);
    const bright = p('fence-off', 79);
    if (
        bright < 200 ||
        p('fence-off', 74) !== 0 ||
        p('fence-off', 75) !== bright ||
        p('plain-off', 75) !== 0 ||
        p('fence-off', 74, 0) !== bright ||
        p('fence-off', 79, 0) !== 0 ||
        p('plain-taa', 74) !== noFence[5][0] ||
        p('fence-taa', 74) < bright * 0.65 ||
        p('fence-taa', 75) !== bright ||
        p('fence-taa', 79) > bright * 0.15 ||
        p('fence-current', 74) !== p('fence-taa', 74) ||
        p('fence-current', 79) !== bright ||
        !same(line('fence-zero', 1), clean) ||
        !same(line('fence-union', 1), clean)
    )
        throw new Error('Fence negative control or mask comparison did not reproduce');
}

function inspectDepthClamp(result) {
    const tracks = result.tracks;
    if (result.errors.length || Object.keys(tracks).length !== Object.keys(depthCases).length)
        throw Error('Incomplete native depth-clamp capture');
    for (const name of Object.keys(depthCases)) {
        const track = tracks[name];
        const draws = track.records.map((r) => r.draws);
        if (
            track.transportErrors.length ||
            track.consoleErrors.length ||
            track.extent.join(',') !== '160,96' ||
            track.scanFromX !== 69 ||
            track.scanY !== 48 ||
            track.records.some((r, i) => r.worldX !== -7 + 8 * i || r.scan.length !== 17 || r.stableScan.length !== 5)
        )
            throw Error('Invalid depth-clamp fixture: ' + name);
        if (name.endsWith('off')) {
            if (draws.flat().length) throw Error('TAA was not disabled: ' + name);
            continue;
        }
        const a = draws[0][0],
            b = draws[1][0];
        const cut = name.endsWith('cut');
        if (
            draws.some((d) => d.length !== 1 || !d[0].inputs.depthTex || d[0].params.slice(0, 2).some(Boolean)) ||
            a.params[2] !== 0 ||
            b.params[2] !== (cut ? 0 : 0.9) ||
            a.inputs.taaPrevTexture !== a.inputs.inputTexture ||
            b.inputs.taaPrevTexture !== (cut ? b.inputs.inputTexture : a.output)
        )
            throw Error('TAA history controls not exercised: ' + name);
    }
    const pixel = (name, x) => tracks[name].records[1].scan[x - 69][0];
    const clean = pixel('off', 79);
    const stable = (name) => tracks[name].records[1].stableScan[2];
    const sameFrames = (a, b) => tracks[a].records.every((f, i) => f.rgbaSha256 === tracks[b].records[i].rgbaSha256);
    if (
        clean < 200 ||
        pixel('off', 74) !== 0 ||
        pixel('stock', 74) < clean * 0.65 ||
        pixel('stock', 79) > clean * 0.15 ||
        !sameFrames('depth', 'off') ||
        stable('stable-off') < 100 ||
        stable('stable-depth') <= stable('stable-off') + 30 ||
        !sameFrames('stable-cut', 'stable-off')
    )
        throw Error('Depth edge, stable accumulation or camera cut acceptance failed');
}

function inspectTransparentControl({ tracks, errors }) {
    const modes = motion.filter((name) => name.startsWith('fence'));
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    if (errors.length || Object.keys(tracks).length !== modes.length)
        throw new Error('Incomplete transparent E12 capture');
    for (const name of modes) {
        const track = tracks[name];
        if (
            track.transportErrors.length ||
            track.consoleErrors.length ||
            !same(track.extent, [160, 96]) ||
            track.scanFromX !== 69 ||
            track.scanY !== 48 ||
            track.records.some((frame, i) => frame.worldX !== -7 + 8 * i || frame.scan.length !== 17)
        )
            throw new Error('Invalid transparent E12 fixture: ' + name);
        if (name === 'fence-off') {
            if (track.records.some((frame) => frame.draws.length)) throw new Error('TAA-off control drew a TAA pass');
            continue;
        }
        const [seed, reuse] = track.records.map((frame) => frame.draws[0]);
        if (
            track.records.some((frame) => frame.draws.length !== 1) ||
            !seed.inputs.depthTex ||
            !reuse.inputs.depthTex ||
            seed.inputs.taaPrevTexture !== seed.inputs.inputTexture ||
            reuse.inputs.taaPrevTexture !== seed.output ||
            !same(seed.params, [0, 0, 0]) ||
            !same(reuse.params, [0, 0, name === 'fence-zero' ? 0 : 0.9])
        )
            throw new Error('Transparent E12 fixture did not exercise the declared history: ' + name);
    }
    const read = (name, frame, x) => tracks[name].records[frame].scan[x - 69][0];
    const stable = (name) => tracks[name].records[1].stableScan[2];
    const bright = read('fence-off', 0, 74);
    const trail = read('fence-taa', 1, 74);
    const clean = tracks['fence-off'].records;
    if (
        bright < 80 ||
        read('fence-off', 1, 75) < bright * 1.5 ||
        read('fence-off', 1, 74) !== 0 ||
        read('fence-off', 1, 79) !== bright ||
        !tracks['fence-zero'].records.every((frame, i) => frame.rgbaSha256 === clean[i].rgbaSha256) ||
        trail < bright * 0.6 ||
        read('fence-taa', 1, 79) > bright * 0.2 ||
        read('fence-current', 1, 74) !== trail ||
        read('fence-current', 1, 79) !== bright ||
        !tracks['fence-union'].records.every((frame, i) => same(frame.scan, clean[i].scan)) ||
        stable('fence-taa') - stable('fence-off') < 30 ||
        stable('fence-union') !== stable('fence-taa')
    )
        throw new Error('Transparent negative control, mask comparison or opaque feedback did not reproduce');
}

const isolationCases = {
    off: { mode: 'fence-off' },
    baseline: { mode: 'fence-taa' },
    isolated: { mode: 'fence-taa', isolate: '1' },
    jitterZero: { mode: 'fence-zero', jitter: '1', resize: '1' },
    jitterOpaque: { mode: 'fence-taa', jitter: '1', opaqueOnly: '1' },
    jitterIsolated: { mode: 'fence-taa', isolate: '1', jitter: '1', resize: '1' },
};

function inspectTransparentIsolation({ tracks, errors }) {
    if (errors.length || Object.keys(tracks).length !== Object.keys(isolationCases).length)
        throw new Error('Incomplete transparent isolation capture');
    for (const [name, options] of Object.entries(isolationCases)) {
        const track = tracks[name];
        if (track.consoleErrors.length || track.transportErrors.length)
            throw new Error('Unexpected browser error in ' + name);
        if (!options.isolate) {
            if (track.records.some(({ draws }) => draws.some((draw) => draw.composite)))
                throw new Error('Unexpected isolation in ' + name);
            continue;
        }
        for (const [i, frame] of track.records.entries()) {
            const [snapshot, resolve, composite] = frame.draws;
            const seed = i !== 1;
            if (
                frame.draws.length !== 3 ||
                !snapshot.snapshot ||
                snapshot.output !== resolve.inputs.inputTexture ||
                (i === 2 && (resolve.width !== 192 || resolve.height !== 112)) ||
                resolve.inputs.taaPrevTexture !==
                    (seed ? resolve.inputs.inputTexture : track.records[i - 1].draws[1].output) ||
                resolve.composite ||
                !composite.composite ||
                composite.inputs.depthTex !== resolve.inputs.inputTexture ||
                resolve.inputs.inputTexture === composite.inputs.inputTexture ||
                composite.inputs.taaPrevTexture !== resolve.output ||
                resolve.params[2] !== (seed ? 0 : 0.9) ||
                (options.jitter && !resolve.params.slice(0, 2).some(Boolean))
            )
                throw new Error('Invalid opaque resolve/composite chain: ' + name);
        }
    }
    const oldEdge = 74 - 69;
    const newEdge = 79 - 69;
    const scan = (name, frame = 1) => tracks[name].records[frame].scan;
    const stable = (name) => tracks[name].records[1].stableScan[2];
    const match = (a, b) => a.every((value, channel) => Math.abs(value - b[channel]) <= 1);
    if (
        scan('baseline')[oldEdge][0] < 70 ||
        JSON.stringify(scan('isolated')) !== JSON.stringify(scan('off')) ||
        stable('isolated') < stable('off') + 30 ||
        !match(scan('jitterIsolated')[oldEdge], scan('jitterOpaque')[oldEdge]) ||
        !match(scan('jitterIsolated')[newEdge], scan('jitterZero')[newEdge]) ||
        stable('jitterIsolated') !== stable('jitterOpaque') ||
        scan('jitterZero', 2)[newEdge][0] < 60 ||
        !match(scan('jitterIsolated', 2)[oldEdge], scan('jitterZero', 2)[oldEdge]) ||
        !match(scan('jitterIsolated', 2)[newEdge], scan('jitterZero', 2)[newEdge])
    )
        throw new Error('Automatic transparent history isolation did not match controls');
}

const dofCases = {
    legacy: { mode: 'plain-taa', dof: '1' },
    zero: { mode: 'plain-taa', dof: '1', isolate: '1' },
    jitter: { mode: 'plain-taa', dof: '1', isolate: '1', jitter: '1', resize: '1', referenceCamera: '1' },
    strong: { mode: 'plain-taa', dof: '1', isolate: '1', jitter: '3' },
    unaligned: { mode: 'plain-taa', dof: '1', isolate: '1', jitter: '3', unaligned: '1' },
    replacement: { mode: 'plain-taa', dof: '1', isolate: '1', customDOF: '1' },
    noDOF: { mode: 'plain-taa', dof: '1', isolate: '1', noDOF: '1', jitter: '1' },
};
const sameDepthCases = {
    off: { mode: 'fence-off', sameDepth: '1', stable: '1' },
    baseline: { mode: 'fence-taa', sameDepth: '1', stable: '1' },
    current: { mode: 'fence-current', sameDepth: '1', stable: '1' },
    union: { mode: 'fence-union', sameDepth: '1', stable: '1' },
};

const immutableCases = Object.fromEntries(
    Object.entries(sameDepthCases).map(([name, { mode }]) => [name, { mode, immutable: '1' }]),
);
immutableCases.offRepeat = { ...immutableCases.off };
immutableCases.nearDepthControl = { ...immutableCases.off, moverDepth: '0.25' };
immutableCases.farDepthControl = { ...immutableCases.off, moverDepth: '-0.25' };

const rigidCases = {
    ...immutableCases,
    auto: { ...immutableCases.baseline, rigid: '1' },
    untrack: { ...immutableCases.baseline, rigid: '1', untrack: '1' },
    authored: { ...immutableCases.current, rigid: '1' },
    jitter: { ...immutableCases.baseline, jitter: '1', rigid: '1' },
    jitterBaseline: { ...immutableCases.baseline, jitter: '1' },
    jitterZero: { ...immutableCases.baseline, mode: 'fence-zero', jitter: '1' },
    cycle: { ...immutableCases.baseline, rigid: '1', jitter: '1', motionCycle: '1' },
    cycleZero: { ...immutableCases.baseline, mode: 'fence-zero', jitter: '1', motionCycle: '1' },
    cut: { ...immutableCases.baseline, rigid: '1', cut: '1' },
    resize: { ...immutableCases.baseline, rigid: '1', resize: '1', referenceCamera: '1' },
};
function inspectRigid(tracks) {
    const px = (name, i, x) => tracks[name].records[i].scan[x - 69][0];
    const params = (name, i) => tracks[name].records[i].draws.find((draw) => !draw.secondary).params;
    const stable = (name, i) => tracks[name].records[i].stableScan[3];
    for (const name of ['auto', 'untrack']) {
        if (
            [0, 1, 2, 3].some(
                (i) => JSON.stringify(tracks[name].records[i].scan) !== JSON.stringify(tracks.off.records[i].scan),
            ) ||
            [1, 2, 3].some((i) => stable(name, i) !== stable('baseline', i)) ||
            params(name, 0)[2] !== 0 ||
            params(name, 1)[3] !== -18 ||
            params(name, 2)[3] !== -17 ||
            params(name, 3)[3] !== 0
        )
            throw Error('Production rigid history failed motion, removal, or stationary recovery: ' + name);
    }
    if (params('authored', 1)[3] !== 0 || px('authored', 1, 74) !== px('current', 1, 74))
        throw Error('Authored mask did not retain precedence');
    if (
        params('jitter', 1)[3] !== -18 ||
        params('jitter', 2)[3] !== -17 ||
        params('jitter', 1)
            .slice(0, 2)
            .every((v) => !v) ||
        Math.abs(px('jitter', 1, 74) - px('jitterZero', 1, 74)) > 2 ||
        px('jitterBaseline', 1, 74) - px('jitter', 1, 74) < 60 ||
        Math.abs(px('jitter', 2, 81) - px('jitterZero', 2, 81)) > 2 ||
        Math.abs(px('jitter', 2, 82) - px('jitterZero', 2, 82)) > 2 ||
        Math.abs(px('jitter', 1, 81) - px('jitterZero', 1, 81)) > 2 ||
        [1, 2, 3].some((i) => stable('jitter', i) !== stable('jitterBaseline', i))
    )
        throw Error('Production rigid history failed phase-matched current-color or local history control');
    const phases = new Set();
    for (let i = 1; i <= 8; i++) {
        phases.add(params('cycle', i).slice(0, 2).join(','));
        if (
            params('cycle', i)[3] !== -18 ||
            [73, 74, 81, 82].some((x) => Math.abs(px('cycle', i, x) - px('cycleZero', i, x)) > 2)
        )
            throw Error('Rigid history failed at Halton phase ' + i);
    }
    if (phases.size !== 8) throw Error('Missing a Halton phase');
    if (
        params('cut', 1)[2] !== 0 ||
        params('cut', 1)[3] !== 0 ||
        params('cut', 2)[3] !== -17 ||
        px('cut', 2, 82) !== 0 ||
        params('resize', 1)[3] !== -18 ||
        params('resize', 2)[2] !== 0 ||
        params('resize', 2)[3] !== 0 ||
        params('resize', 3)[2] !== 0.9 ||
        params('resize', 3)[3] !== 0 ||
        tracks.resize.records[2].extent.join(',') !== '192,112' ||
        tracks.resize.records.some((record, i) => {
            const draws = record.draws.filter((draw) => draw.secondary);
            return draws.length !== 1 || draws[0].params[3] !== 0 || draws[0].params[2] !== (i ? 0.95 : 0);
        })
    )
        throw Error('Rigid history did not isolate a second camera or reseed after cut/resize');
}

function inspectImmutable(tracks) {
    const at = (name, frame, x) => tracks[name].records[frame].scan[x - 69][0];
    const control = (name, frame) => tracks[name].records[frame].stableScan[3];
    for (const [name, track] of Object.entries(tracks)) {
        const cycle = name === 'cycle' || name === 'cycleZero';
        if (track.records.some((frame, i) => frame.moverActive !== (cycle || i < 2)))
            throw Error('Missing immutable fixture removal frame');
    }
    if (tracks.off.records.some((frame, i) => frame.rgbaSha256 !== tracks.offRepeat.records[i].rgbaSha256))
        throw Error('Immutable fixture did not repeat across independent page loads');
    if (
        at('off', 0, 74) < 200 ||
        at('off', 1, 82) < 200 ||
        at('off', 1, 74) !== 0 ||
        at('off', 2, 82) !== 0 ||
        ['nearDepthControl', 'farDepthControl'].some((name) => at(name, 0, 74) !== 0 || at(name, 1, 82) !== 0)
    )
        throw Error('Equality-only coplanar draw did not distinguish matched/offset hardware depth');
    if (
        at('baseline', 1, 74) < 150 ||
        at('current', 1, 74) !== at('baseline', 1, 74) ||
        at('baseline', 2, 82) < 100 ||
        at('current', 2, 82) < 100 ||
        [0, 1, 2, 3].some(
            (i) => JSON.stringify(tracks.union.records[i].scan) !== JSON.stringify(tracks.off.records[i].scan),
        ) ||
        control('baseline', 1) <= control('off', 1) + 30 ||
        [1, 2, 3].some((i) => control('union', i) !== control('baseline', i))
    )
        throw Error('Immutable coplanar motion/removal or same-row history control did not reproduce');
}

function inspectSameDepth(tracks) {
    const scan = (name, frame) => tracks[name].records[frame].scan.map((pixel) => pixel[0]);
    const [oldEdge, newEdge] = [74 - 69, 79 - 69];
    const stable = (name) => tracks[name].records[1].stableScan[2];
    const old = scan('off', 0),
        off = scan('off', 1),
        base = scan('baseline', 1),
        current = scan('current', 1);
    if (
        old[oldEdge] < 200 ||
        old[newEdge] !== 0 ||
        off[oldEdge] !== 0 ||
        off[newEdge] < 200 ||
        base[oldEdge] < 150 ||
        base[newEdge] > 30 ||
        current[oldEdge] !== base[oldEdge] ||
        current[newEdge] !== off[newEdge] ||
        [0, 1].some((i) => JSON.stringify(scan('union', i)) !== JSON.stringify(scan('off', i))) ||
        stable('baseline') <= stable('off') + 30 ||
        stable('union') !== stable('baseline') ||
        tracks.baseline.records[1].draws[0].params[2] !== 0.9
    )
        throw Error('Coplanar motion negative control or current/previous mask comparison did not reproduce');
}

function inspectDOF(tracks) {
    const taps = (scan, from, count) => Math.max(...scan.slice(from, from + count));
    const classify = (track) => track.records.reduce((sum, frame) => sum + frame.dof.mismatch, 0);
    for (const [name, track] of Object.entries(tracks)) {
        const options = dofCases[name];
        const phaseSequence = [];
        for (const [i, frame] of track.records.entries()) {
            const { draws, extent, dof } = frame;
            const primary = draws.filter((draw) => !draw.secondary);
            const secondary = draws.filter((draw) => draw.secondary);
            const co = primary.find((draw) => draw.layout === 'dof-coc');
            const combine = primary.find((draw) => draw.layout === 'dof-combine');
            const comp = primary.find((draw) => draw.composite);
            const resolve = primary.find((draw) => draw.params && !draw.snapshot && !draw.composite);
            if (options.noDOF) {
                if (!comp || co || combine) throw Error('Expected only transparent isolation in ' + name);
                continue;
            }
            if (!co || !combine || !resolve || !co.inputs.DepthTex || combine.inputs.cocTex !== co.output)
                throw Error('Missing CoC or combine graph in ' + name);
            if (!options.isolate || options.customDOF) {
                if (comp || resolve.inputs.inputTexture !== combine.output || co.coc[3] !== 0)
                    throw Error('Legacy DOF order changed in ' + name);
                continue;
            }
            const pre = primary.find((draw) => draw.layout === 'dof-prefilter');
            const seed = i === 0 || (i === 9 && options.resize);
            const prev = track.records[i - 1]?.draws.find(
                (d) => !d.secondary && d.params && !d.snapshot && !d.composite,
            );
            if (
                !comp ||
                !primary[0].snapshot ||
                primary[0].output !== resolve.inputs.inputTexture ||
                resolve.params[2] !== (seed ? 0 : 0.9) ||
                resolve.inputs.taaPrevTexture !== (seed ? resolve.inputs.inputTexture : prev?.output) ||
                co.inputs.DepthTex !== resolve.inputs.depthTex ||
                combine.inputs.colorTex !== comp.output ||
                pre?.inputs.colorTex !== comp.output ||
                pre?.inputs.cocTex !== co.output ||
                primary.indexOf(comp) >= primary.indexOf(co) ||
                co.coc[3] !== 1 ||
                co.width !== extent[0] ||
                co.height !== extent[1] ||
                co.phase.some((n, axis) => Math.abs(n + (options.unaligned ? 0 : comp.params[axis] / 2)) > 1e-9)
            )
                throw Error('Wrong depth phase, graph or history in ' + name);
            if (dof.foreground < 1000 || dof.background < 1000)
                throw Error('Focus-edge measurement did not see both surfaces in ' + name);
            const scan = dof.scan[1];
            const mid = extent[0] === 160 ? 40 : 51;
            if (scan.coc[mid] < 121 || scan.coc[mid] > 136 || scan.final[mid] < 200 || scan.coc.at(-12) < 245)
                throw Error('Known near focus or far blur control failed in ' + name);
            if (name === 'zero' && i < 2) {
                const [gone, arrived] = [taps(scan.final, 70, 12), taps(scan.final, 90, 16)];
                if (i === 0 ? gone < 40 || arrived > 2 : gone > 2 || arrived < 40)
                    throw Error('DOF motion fixture did not preserve the current translucent signal');
            }
            phaseSequence.push(comp.params.slice(0, 2).join(','));
            if (options.referenceCamera) {
                const refCoC = secondary.find((d) => d.layout === 'dof-coc');
                const refCombine = secondary.find((d) => d.layout === 'dof-combine');
                const refTAA = secondary.find((d) => d.params);
                if (
                    !refCoC ||
                    !refCombine ||
                    !refTAA ||
                    secondary.some((d) => d.composite || d.snapshot) ||
                    refCoC.coc[0] !== 9.975 ||
                    refCoC.coc[3] !== 0 ||
                    refCoC.inputs.DepthTex === co.inputs.DepthTex ||
                    refTAA.inputs.inputTexture !== refCombine.output ||
                    dof.referenceFarCoC < 121 ||
                    dof.referenceFarCoC > 136
                )
                    throw Error('Independent camera lost its original focus or pass order');
            }
        }
        if (options.jitter && !options.noDOF && new Set(phaseSequence.slice(0, 8)).size !== 8)
            throw Error('Did not exercise a full distinct Halton cycle in ' + name);
        if (options.resize && track.records[9].extent.join(',') !== '192,112') throw Error('Missing DOF resize case');
    }
    if (
        classify(tracks.zero) ||
        classify(tracks.jitter) ||
        classify(tracks.strong) > 10 ||
        classify(tracks.unaligned) < 80
    )
        throw Error('DOF focus-edge alignment or strong-jitter negative control did not reproduce');
    const finalChanged = tracks.strong.records.some(
        (r, i) =>
            JSON.stringify(r.dof.scan.map((s) => s.final)) !==
            JSON.stringify(tracks.unaligned.records[i].dof.scan.map((s) => s.final)),
    );
    if (!finalChanged) throw Error('CoC negative control did not affect the measured final image');
}

async function main([executable, output, flag, ...rest]) {
    if (
        !executable ||
        !output ||
        rest.length ||
        (flag &&
            ![
                '--expect-baseline',
                '--expect-isolation',
                '--expect-jitter',
                '--expect-motion',
                '--expect-transparent',
                '--expect-transparent-isolation',
                '--expect-depth-clamp',
                '--expect-runtime',
                '--expect-dof-isolation',
                '--expect-same-depth-control',
                '--expect-immutable-depth-control',
                '--expect-rigid-motion',
            ].includes(flag))
    )
        throw new Error(
            'Usage: node taa-native-probe.cjs <WPE or Chrome headless shell executable> <new-report.json> [--expect-baseline|--expect-isolation|--expect-jitter|--expect-motion|--expect-depth-clamp|--expect-transparent|--expect-transparent-isolation|--expect-runtime|--expect-dof-isolation|--expect-same-depth-control|--expect-immutable-depth-control|--expect-rigid-motion]',
        );
    const depthClamp = flag === '--expect-depth-clamp';
    const transparent = flag === '--expect-transparent';
    const isolation = flag === '--expect-transparent-isolation';
    const dof = flag === '--expect-dof-isolation';
    const sameDepth = flag === '--expect-same-depth-control';
    const rigid = flag === '--expect-rigid-motion';
    const immutable = flag === '--expect-immutable-depth-control' || rigid;
    const coplanarCases = rigid ? rigidCases : immutable ? immutableCases : sameDepthCases;
    const motionProbe =
        dof || sameDepth || immutable || depthClamp || transparent || isolation || flag === '--expect-motion';
    const binding = verifySourceBinding(root, files['/build/cocosair.module.js'][1]);
    if (!binding.matches) throw new Error('Native probe requires an SDK bound to the current src bytes');
    const hashes = {};
    for (const [route, asset] of Object.entries(files)) {
        asset[1] = readFileSync(asset[1]);
        hashes[route] = createHash('sha256').update(asset[1]).digest('hex');
    }
    const server = createServer((req, res) => {
        const route = new URL(req.url, 'http://localhost').pathname;
        const page = motionProbe ? html.replace('/fixture.mjs', '/motion.mjs') : html;
        const asset = route === '/' ? ['text/html', page] : files[route];
        if (!asset) return res.writeHead(404).end();
        res.writeHead(200, { 'Content-Type': asset[0], 'Cache-Control': 'no-store' }).end(asset[1]);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    let browser;
    const result = { mode: 'native-webgl2-custom-pipeline', assetHashes: hashes, binding, tracks: {}, errors: [] };
    try {
        const chrome = executable.includes('chrome-headless-shell');
        browser = await (chrome ? chromium : webkit).launch({
            executablePath: resolve(executable),
            ...(chrome ? { chromiumSandbox: true } : {}),
        });
        result.browserVersion = browser.version();
        const modes =
            dof || sameDepth || immutable
                ? Object.keys(dof ? dofCases : coplanarCases)
                : isolation
                  ? Object.keys(isolationCases)
                  : depthClamp
                    ? Object.keys(depthCases)
                    : transparent
                      ? motion.filter((name) => name.startsWith('fence'))
                      : motionProbe
                        ? motion.slice()
                        : ['off', 'single', 'both'];
        if (flag === '--expect-runtime') modes.push('runtime', 'runtime-control');
        if (flag === '--expect-jitter') modes.push('isolated-jitter');
        if (flag === '--expect-isolation') modes.push('isolated', 'isolated-control', 'isolated-b');
        for (const mode of modes) {
            const page = await browser.newPage({ viewport: { width: 384, height: 256 }, deviceScaleFactor: 1 });
            const consoleErrors = [];
            const transportErrors = [];
            page.on('pageerror', (error) => transportErrors.push(error.message));
            page.on('requestfailed', (request) => transportErrors.push(request.failure()?.errorText));
            page.on('response', (response) => {
                if (response.status() >= 400) transportErrors.push(`HTTP ${response.status()} ${response.url()}`);
            });
            page.on('console', (event) => {
                if (event.type() === 'error') consoleErrors.push(event.text());
            });
            try {
                const query = dof
                    ? { ...dofCases[mode], transparent: '1' }
                    : sameDepth || immutable
                      ? coplanarCases[mode]
                      : isolation
                        ? { ...isolationCases[mode], transparent: '1', stable: '1' }
                        : depthClamp
                          ? depthCases[mode]
                          : transparent
                            ? { mode, transparent: '1', stable: '1' }
                            : motionProbe
                              ? { mode, stock: '1' }
                              : { mode };
                await page.goto(`http://127.0.0.1:${server.address().port}/?${new URLSearchParams(query)}`);
                await page.waitForFunction(() => typeof window.__probe === 'function', null, { timeout: 15000 });
                const data = await page.evaluate(() => window.__probe());
                if (
                    data.mode !== query.mode ||
                    !data.webgl2 ||
                    !data.rgba16f ||
                    data.records.length !==
                        (dof
                            ? 10
                            : query.motionCycle === '1'
                              ? 9
                              : immutable
                                ? 4
                                : motionProbe
                                  ? query.resize === '1'
                                      ? 3
                                      : 2
                                  : 5)
                )
                    throw new Error(`Incomplete or unsupported track: ${mode}`);
                result.tracks[mode] = {
                    ...data,
                    check: motionProbe ? null : inspect(data),
                    consoleErrors,
                    transportErrors,
                };
            } catch (error) {
                result.errors.push(`${mode}: ${error.message}`, ...transportErrors, ...consoleErrors);
            } finally {
                await page.close();
            }
        }
    } finally {
        try {
            await browser?.close();
        } finally {
            await new Promise((resolve) => server.close(resolve));
            writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
        }
    }
    if (dof || sameDepth || immutable) {
        if (
            result.errors.length ||
            Object.values(result.tracks).some((t) => t.consoleErrors.length || t.transportErrors.length)
        )
            throw Error('Native DOF or same-depth capture failed: ' + result.errors.join('; '));
        if (dof) inspectDOF(result.tracks);
        else if (immutable) {
            inspectImmutable(result.tracks);
            if (rigid) inspectRigid(result.tracks);
        } else inspectSameDepth(result.tracks);
        return;
    }
    if (isolation) {
        inspectTransparentIsolation(result);
        return;
    }
    if (transparent) {
        inspectTransparentControl(result);
        return;
    }
    if (depthClamp) {
        inspectDepthClamp(result);
        return;
    }
    if (flag === '--expect-motion') {
        inspectMotion(result);
        return;
    }
    const { off, single, both } = result.tracks;
    if (
        result.errors.length ||
        !both ||
        !off ||
        !single ||
        Object.values(result.tracks).some((t) => t.transportErrors.length)
    )
        throw new Error('Invalid or incomplete capture');
    const offStart = off.records[0].pixels;
    if (
        offStart.A.center[0] <= offStart.A.center[1] ||
        offStart.B.center[1] <= offStart.B.center[0] ||
        !offStart.A.sha256 ||
        !offStart.B.sha256 ||
        offStart.A.sha256 === offStart.B.sha256 ||
        [off, single].some((t) => t.check.readbackErrors || t.consoleErrors.length || t.check.badHistory)
    ) {
        throw new Error('TAA-off/single-camera controls failed');
    }
    if (flag === '--expect-baseline' || flag === '--expect-isolation' || flag === '--expect-jitter') {
        if (both.check.badHistory !== 5 || both.check.wrongPreviousMatrix !== 5 || both.check.changedMaterial !== 3)
            throw new Error('Expected contamination did not reproduce');
    } else if (Object.values(both.check).some(Boolean) || both.consoleErrors.length)
        throw new Error('Dual-camera native TAA invariant failed: see report');

    if (flag === '--expect-runtime') {
        const { runtime, 'runtime-control': control } = result.tracks;
        const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
        if (
            [runtime, control].some(
                (track) => !track || Object.values(track.check).some(Boolean) || track.consoleErrors.length,
            )
        )
            throw new Error('Runtime history control failed');
        const jitterAxes = new Set();
        for (const [i, frame] of runtime.records.entries()) {
            if (frame.alias || frame.pixels.B.sha256 !== control.records[i].pixels.B.sha256)
                throw new Error('Second camera changed across the first camera cut or resize');
            for (const draw of frame.captures) {
                const previous = runtime.records[i - 1]?.captures.find((d) => d.name === draw.name);
                const seed = !previous || (draw.name === 'A' && i >= 3);
                if (!seed) {
                    for (const [axis, offset] of draw.atQueue.params.slice(0, 2).entries()) {
                        if (Number.isFinite(offset) && Math.abs(offset) > 0.00001) jitterAxes.add(draw.name + axis);
                    }
                }
                if (
                    draw.output === draw.inputs.taaPrevTexture ||
                    draw.inputs.taaPrevTexture !== (seed ? draw.inputs.inputTexture : previous.output) ||
                    !same(draw.atQueue.previous, seed ? draw.current : previous.current) ||
                    !same(draw.atQueue, draw.afterFrame) ||
                    draw.atQueue.params[2] !== (seed ? 0 : draw.name === 'A' ? 0.95 : 0.75)
                )
                    throw new Error(`Runtime TAA boundary failed: ${draw.name}/${i}`);
            }
        }
        if (jitterAxes.size !== 4) throw new Error('Runtime history was not exercised with jitter on both camera axes');
        if (runtime.records[4].pixels.A.width !== 192 || runtime.records[4].pixels.A.height !== 112)
            throw new Error('Missing runtime resize readback');
    }

    if (flag === '--expect-jitter') {
        const track = result.tracks['isolated-jitter'];
        if (!track || Object.values(track.check).some(Boolean) || track.consoleErrors.length)
            throw new Error('Native pixel-jitter control failed');
        const nonzero = new Set();
        for (const [i, frame] of track.records.entries()) {
            if (frame.alias) throw new Error('Native pixel-jitter control aliased camera materials');
            for (const draw of frame.captures) {
                const { baseline, pixels } = draw.projectionProof;
                if (
                    draw.name === 'A'
                        ? !(baseline[11] === -1 && baseline[15] === 0)
                        : !(baseline[11] === 0 && baseline[15] === 1)
                )
                    throw new Error('Unexpected native projection type');
                const extent = draw.name === 'B' ? [132, 75] : i < 4 ? [160, 96] : [192, 112];
                const near = (a, b) => Math.abs(a - b) < 1e-8;
                if (draw.width !== extent[0] || draw.height !== extent[1])
                    throw new Error('Unexpected native post-process extent');
                for (const depth of [2, 8]) {
                    const at = (matrix, axis) =>
                        (-depth * matrix[8 + axis] + matrix[12 + axis]) / (-depth * matrix[11] + matrix[15]);
                    for (const [axis, size] of extent.entries()) {
                        const ndc = at(draw.beforeProj, axis) - at(baseline, axis);
                        if (Math.abs(pixels[axis]) > 0.01) nonzero.add(draw.name + axis);
                        if (!near((ndc * size) / 2, pixels[axis]) || !near(draw.atQueue.params[axis], -ndc))
                            throw new Error('Same-frame pixel shift or signed native material upload mismatch');
                    }
                }
            }
        }
        if (nonzero.size !== 4) throw new Error('Insufficient native jitter coverage on both axes');
    }

    if (flag === '--expect-isolation') {
        const isolated = result.tracks.isolated;
        const bControl = result.tracks['isolated-control'];
        const bOnly = result.tracks['isolated-b'];
        if (
            [isolated, bControl, bOnly].some(
                (t) => !t || Object.values(t.check).some(Boolean) || t.consoleErrors.length,
            )
        )
            throw new Error('The isolation or control tracks is not clean');
        for (const [i, f] of isolated.records.entries()) {
            const [a, b] = ['A', 'B'].map((name) => f.captures.find((d) => d.name === name));
            if (!a || !b) throw new Error(`Missing camera draw in isolation frame ${i}`);
            const priorB = isolated.records[i - 1]?.captures.find((d) => d.name === 'B');
            const expectedBHistory = priorB?.output ?? b.inputs.inputTexture;
            if (
                f.alias ||
                b.inputs.taaPrevTexture !== expectedBHistory ||
                JSON.stringify(b.atQueue.previous) !== JSON.stringify(priorB?.current ?? b.current) ||
                JSON.stringify(b.atQueue) !== JSON.stringify(b.afterFrame) ||
                JSON.stringify(a.atQueue) !== JSON.stringify(a.afterFrame) ||
                !f.pixels.B.sha256 ||
                b.atQueue.params[2] !== 0.75 ||
                a.atQueue.params[2] !== 0.95 ||
                f.pixels.B.sha256 !== bControl.records[i].pixels.B.sha256 ||
                (i >= 3 &&
                    (a.inputs.taaPrevTexture !== a.inputs.inputTexture ||
                        JSON.stringify(a.atQueue.previous) !== JSON.stringify(a.current))) ||
                (i === 4 && (f.pixels.A.width !== 192 || f.pixels.A.height !== 112))
            )
                throw new Error(`Camera-local cut/resize or B pixel isolation failed in frame ${i}`);
        }
    }
}

main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
