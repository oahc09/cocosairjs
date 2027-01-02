'use strict';
// Pure verification; updating a snapshot is always an explicit, separate review.
function checkReviewedDrift({ observed, reviewed, mapping, digestPair }) {
    const errors = [],
        actual = new Set(observed),
        pins = new Map(reviewed.map((r) => [r.path, r]));
    if (pins.size !== reviewed.length) errors.push('duplicate registered source path');
    const records = new Map(mapping.map((row) => [row.airPath, row]));
    for (const path of actual) {
        const pin = pins.get(path);
        if (!pin) {
            errors.push('unreviewed source difference: ' + path);
            continue;
        }
        const row = records.get('src/' + path);
        if (!row?.modified || row.upstreamPath !== path || !row.reason?.trim())
            errors.push('missing exact source map/reason: ' + path);
        const pair = digestPair(path);
        if (
            !/^[0-9a-f]{64}$/.test(pin.airSha256) ||
            !/^[0-9a-f]{64}$/.test(pin.upstreamSha256) ||
            pair.airSha256 !== pin.airSha256 ||
            pair.upstreamSha256 !== pin.upstreamSha256
        )
            errors.push('source bytes differ from reviewed pair: ' + path);
    }
    for (const path of pins.keys()) if (!actual.has(path)) errors.push('snapshot entry no longer differs: ' + path);
    return errors;
}
module.exports = { checkReviewedDrift };
