// Local application screenshots. No browser launch, baseline promotion or canonical evidence writes.
const { PNG } = require('pngjs');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

function comparePng(baseline, actual, { roi, tolerance = 0, maxChangedRatio = 0 } = {}) {
    if (!Number.isInteger(tolerance) || tolerance < 0 || tolerance > 255)
        throw RangeError('Expected integer tolerance in [0,255]');
    if (!Number.isFinite(maxChangedRatio) || maxChangedRatio < 0 || maxChangedRatio > 1)
        throw RangeError('Expected maxChangedRatio in [0,1]');
    const a = PNG.sync.read(baseline);
    const b = PNG.sync.read(actual);
    if (a.width !== b.width || a.height !== b.height)
        throw Error(`PNG dimensions changed: ${a.width}x${a.height} to ${b.width}x${b.height}`);
    const region = roi === undefined ? { x: 0, y: 0, width: a.width, height: a.height } : roi;
    const { x, y, width, height } = region;
    if (
        ![x, y, width, height].every(Number.isSafeInteger) ||
        x < 0 ||
        y < 0 ||
        width <= 0 ||
        height <= 0 ||
        x + width > a.width ||
        y + height > a.height
    )
        throw RangeError('ROI must be a nonempty integer rectangle inside both images');
    const mask = new PNG({ width, height });
    let changedPixels = 0;
    let maxDelta = 0;
    let firstDifference = null;
    for (let row = 0; row < height; row++) {
        for (let column = 0; column < width; column++) {
            const offset = ((y + row) * a.width + x + column) * 4;
            let delta = 0;
            for (let c = 0; c < 4; c++) delta = Math.max(delta, Math.abs(a.data[offset + c] - b.data[offset + c]));
            maxDelta = Math.max(maxDelta, delta);
            const pixel = (row * width + column) * 4;
            mask.data[pixel + 3] = 255;
            if (delta > tolerance) {
                changedPixels++;
                mask.data[pixel] = 255;
                firstDifference ??= { x: x + column, y: y + row };
            }
        }
    }
    const changedRatio = changedPixels / (width * height);
    return {
        passed: changedRatio <= maxChangedRatio,
        size: [a.width, a.height],
        roi: { x, y, width, height },
        tolerance,
        maxChangedRatio,
        changedPixels,
        changedRatio,
        maxDelta,
        firstDifference,
        diff: PNG.sync.write(mask),
    };
}

function run(argv) {
    const args = new Map();
    for (const item of argv) {
        const match = /^--(baseline|actual|out|roi|tolerance|max-changed-ratio)=(.+)$/.exec(item);
        if (!match || args.has(match[1]) || !match[2].trim()) throw Error('Invalid or repeated argument: ' + item);
        args.set(match[1], match[2]);
    }
    const out = args.get('out');
    if (!out || !args.has('baseline') || !args.has('actual'))
        throw Error(
            'Use --baseline=<png> --actual=<png> --out=<new-directory> [--roi=x,y,width,height] [--tolerance=0] [--max-changed-ratio=0]',
        );
    fs.mkdirSync(out);
    const report = { schema: 'air-png-comparison/1', completed: false, passed: false, inputs: {} };
    const write = (name, bytes) => fs.writeFileSync(path.join(out, name), bytes, { flag: 'wx' });
    const read = (name) => {
        const bytes = fs.readFileSync(args.get(name));
        const file = name + '.png';
        write(file, bytes);
        report.inputs[name] = { file, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
        return bytes;
    };
    try {
        const baseline = read('baseline');
        const actual = read('actual');
        let roi;
        if (args.has('roi')) {
            const fields = args.get('roi').split(',');
            if (fields.length !== 4 || fields.some((value) => !value.trim())) throw Error('Use --roi=x,y,width,height');
            const [x, y, width, height] = fields.map(Number);
            roi = { x, y, width, height };
        }
        const { diff, ...result } = comparePng(baseline, actual, {
            roi,
            tolerance: Number(args.get('tolerance') ?? 0),
            maxChangedRatio: Number(args.get('max-changed-ratio') ?? 0),
        });
        write('diff.png', diff);
        Object.assign(report, result, { completed: true, diff: 'diff.png' });
        if (!result.passed) report.error = 'Changed pixel ratio exceeds the allowed maximum';
    } catch (error) {
        report.error = String(error.message || error);
    }
    write('report.json', JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report));
    return report.passed ? 0 : report.completed ? 1 : 2;
}

module.exports = { comparePng };
if (require.main === module) {
    try {
        process.exitCode = run(process.argv.slice(2));
    } catch (error) {
        console.error(error.message);
        process.exitCode = 2;
    }
}
