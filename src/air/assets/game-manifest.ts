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

/** Byte-level identity and declared metadata for a game asset (not decoded engine ownership). */
export interface AirGameAsset {
    readonly id: string;
    readonly path: string;
    readonly pack: string;
    readonly bytes: number;
    readonly sha256: string;
    readonly dependencies: readonly string[];
    /** Required declaration; the release owner must separately validate the actual license. */
    readonly license: string;
}
export interface AirGameManifestData {
    readonly version: 1;
    readonly assets: readonly AirGameAsset[];
}
export interface AirGameManifest {
    readonly data: AirGameManifestData;
    get(id: string): AirGameAsset;
    /** Dependencies before dependents; stable tie order, no duplicate assets. */
    order(ids: readonly string[]): readonly AirGameAsset[];
    /** A raw-byte cache identity, independent of path and logical id. */
    cacheKey(id: string): string;
    /** Verify a private copy of the exact provided view; return that copy only on success. */
    verify(id: string, bytes: Uint8Array): Promise<Uint8Array>;
}

function fail(detail: string): never {
    throw Object.assign(new Error('[AIR_E_MANIFEST] ' + detail), { code: 'AIR_E_MANIFEST' });
}
const portableID = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
const hash = /^[a-f0-9]{64}$/;
const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const safePart = (part: string): boolean => portableID.test(part) && !part.endsWith('.') && !reserved.test(part);
const relativePath = (path: string): boolean => path.split('/').every(safePart);
const less = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function createAirGameManifest(input: AirGameManifestData): AirGameManifest {
    if (!input || input.version !== 1 || !Array.isArray(input.assets)) fail('unsupported manifest version/shape');
    const records = new Map<string, AirGameAsset>();
    const paths = new Set<string>();
    for (const asset of input.assets) {
        if (!asset || typeof asset.id !== 'string' || !safePart(asset.id) || records.has(asset.id)) {
            fail('invalid or duplicate asset id: ' + asset?.id);
        }
        if (typeof asset.path !== 'string' || !relativePath(asset.path) || paths.has(asset.path.toLowerCase())) {
            fail('invalid or conflicting portable path: ' + asset.path);
        }
        if (typeof asset.pack !== 'string' || !safePart(asset.pack) || asset.pack !== asset.pack.toLowerCase()) {
            fail('invalid package: ' + asset.pack);
        }
        if (
            !Number.isSafeInteger(asset.bytes) ||
            asset.bytes < 0 ||
            typeof asset.sha256 !== 'string' ||
            !hash.test(asset.sha256)
        ) {
            fail('invalid byte identity: ' + asset.id);
        }
        if (
            !Array.isArray(asset.dependencies) ||
            !asset.dependencies.every((d: unknown) => typeof d === 'string' && safePart(d)) ||
            new Set(asset.dependencies).size !== asset.dependencies.length
        ) {
            fail('invalid or duplicate dependency: ' + asset.id);
        }
        if (typeof asset.license !== 'string' || !asset.license.trim())
            fail('license declaration missing: ' + asset.id);
        paths.add(asset.path.toLowerCase());
        records.set(
            asset.id,
            Object.freeze({
                id: asset.id,
                path: asset.path,
                pack: asset.pack,
                bytes: asset.bytes,
                sha256: asset.sha256,
                dependencies: Object.freeze([...asset.dependencies].sort(less)),
                license: asset.license,
            }),
        );
    }
    const assets = Object.freeze([...records.values()].sort((a, b) => less(a.id, b.id)));
    const get = (id: string): AirGameAsset => records.get(id) ?? fail('unknown asset: ' + id);
    const order = (ids: readonly string[]): readonly AirGameAsset[] => {
        const state = new Map<string, 1 | 2>();
        const result: AirGameAsset[] = [];
        // Iterative depth-first topological traversal avoids unbounded JS call-stack recursion.
        for (const id of [...new Set(ids)].sort(less)) {
            if (state.get(id) === 2) continue;
            const stack: Array<{ id: string; exit: boolean }> = [{ id, exit: false }];
            while (stack.length) {
                const step = stack.pop()!;
                if (step.exit) {
                    state.set(step.id, 2);
                    result.push(get(step.id));
                    continue;
                }
                if (state.get(step.id) === 2) continue;
                if (state.get(step.id) === 1) fail('cyclic asset dependency: ' + step.id);
                const asset = get(step.id);
                state.set(step.id, 1);
                stack.push({ id: step.id, exit: true });
                for (let i = asset.dependencies.length - 1; i >= 0; i--) {
                    stack.push({ id: asset.dependencies[i], exit: false });
                }
            }
        }
        return Object.freeze(result);
    };
    // Validate every entry upfront, not only the requested scene's closure.
    order(assets.map((a) => a.id));
    return {
        data: Object.freeze({ version: 1 as const, assets }),
        get,
        order,
        cacheKey(id) {
            return 'sha256:' + get(id).sha256;
        },
        async verify(id, bytes) {
            const record = get(id);
            if (!(bytes instanceof Uint8Array) || bytes.byteLength !== record.bytes)
                fail('byte length mismatch: ' + id);
            // Do not return an aliased buffer after the async hash; the caller may mutate its original view.
            const copy = new Uint8Array(bytes);
            const subtle = typeof crypto !== 'undefined' ? crypto.subtle : undefined;
            if (!subtle) fail('SHA-256 unavailable (requires a secure context)');
            const digest = new Uint8Array(await subtle.digest('SHA-256', copy));
            const actual = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
            if (actual !== record.sha256) fail('SHA-256 mismatch: ' + id);
            return copy;
        },
    };
}
