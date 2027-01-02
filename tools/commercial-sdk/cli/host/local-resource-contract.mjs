// D03/D05 portable resource layer, deliberately independent of the desktop shell.
// Immutable, hash-checked in-memory fixture; real large title streaming is a separate adapter.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const mime = Object.freeze({
    '.html': 'text/html;charset=utf-8',
    '.js': 'text/javascript;charset=utf-8',
    '.mjs': 'text/javascript;charset=utf-8',
    '.css': 'text/css;charset=utf-8',
    '.json': 'application/json',
    '.wasm': 'application/wasm',
    '.png': 'image/png',
    '.wav': 'audio/wav',
    '.glb': 'model/gltf-binary',
    '.gltf': 'model/gltf+json',
    '.atlas': 'text/plain;charset=utf-8',
    '.fnt': 'text/plain;charset=utf-8',
    '.ktx2': 'image/ktx2',
    '.bin': 'application/octet-stream',
});
const windowsReserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
export function validateAssetId(id) {
    if (typeof id !== 'string' || id.length === 0 || id.length > 1024) return false;
    return id
        .split('/')
        .every(
            (s) =>
                /^[A-Za-z0-9_.-]+$/.test(s) && s !== '.' && s !== '..' && !s.endsWith('.') && !windowsReserved.test(s),
        );
}
export function supportedAssetId(id) {
    return validateAssetId(id) && Object.hasOwn(mime, path.extname(id).toLowerCase());
}
export function parseRequestTarget(raw) {
    // Inspect original request target before URL normalization, not parsed pathname.
    if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//') || /[?#\\%\x00-\x20\x7f]/.test(raw))
        return null;
    const id = raw.slice(1);
    return validateAssetId(id) ? id : null;
}
export function mountAssets(root, records, { maxFile = 32 * 1024 * 1024, maxTotal = 128 * 1024 * 1024 } = {}) {
    if (!Array.isArray(records) || records.length === 0) throw Error('invalid manifest');
    const base = realpathSync(root),
        table = new Map(),
        casefold = new Set();
    let total = 0;
    for (const entry of records) {
        if (
            !entry ||
            !validateAssetId(entry.id) ||
            !Number.isSafeInteger(entry.size) ||
            entry.size < 0 ||
            entry.size > maxFile ||
            !/^[0-9a-f]{64}$/.test(entry.sha256)
        )
            throw Error('invalid manifest record');
        const low = entry.id.toLowerCase(),
            type = mime[path.extname(entry.id).toLowerCase()];
        if (!type || casefold.has(low)) throw Error('unsupported or duplicate asset');
        casefold.add(low);
        let file = base;
        const parts = entry.id.split('/');
        parts.forEach((part, i) => {
            file = path.join(file, part);
            const st = lstatSync(file);
            if (st.isSymbolicLink() || (i === parts.length - 1 ? !st.isFile() : !st.isDirectory()))
                throw Error('not a regular asset');
        });
        const resolved = realpathSync(file),
            rel = path.relative(base, resolved);
        if (rel !== entry.id.split('/').join(path.sep) || rel.startsWith('..' + path.sep) || path.isAbsolute(rel))
            throw Error('asset escaped root');
        const st = lstatSync(resolved);
        if (st.size !== entry.size || st.size > maxFile || total + st.size > maxTotal)
            throw Error('asset size invalid');
        const bytes = readFileSync(resolved);
        if (bytes.length !== entry.size || digest(bytes) !== entry.sha256) throw Error('asset digest mismatch');
        total += bytes.length;
        table.set(entry.id, { bytes, type });
    }
    return Object.freeze({
        count: table.size,
        bytes: total,
        get(raw) {
            const id = parseRequestTarget(raw),
                found = id && table.get(id);
            return found ? { type: found.type, bytes: Buffer.from(found.bytes) } : null;
        },
    });
}
export function resourceResponse(mount, { method, target, host, allowedHost, origin, fetchSite }) {
    const headers = {
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
        'Cross-Origin-Resource-Policy': 'same-origin',
    };
    function deny(status) {
        return { status, headers, body: Buffer.alloc(0) };
    }
    if (host !== allowedHost || (origin != null && origin !== 'http://' + allowedHost) || fetchSite === 'cross-site')
        return deny(403);
    if (method !== 'GET' && method !== 'HEAD') return { ...deny(405), headers: { ...headers, Allow: 'GET, HEAD' } };
    const id = parseRequestTarget(target);
    if (!id) return deny(400);
    const asset = mount.get(target);
    if (!asset) return deny(404);
    return {
        status: 200,
        headers: { ...headers, 'Content-Type': asset.type, 'Content-Length': String(asset.bytes.length) },
        body: method === 'HEAD' ? Buffer.alloc(0) : asset.bytes,
    };
}
