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
import type { AirGameAsset, AirGameManifest } from './game-manifest';

export interface AirAssetPackOptions {
    manifest: AirGameManifest;
    /** Base directory URL. Relative URLs resolve against document.baseURI. */
    baseURL: string;
    maxBytes: number;
    concurrency?: number;
    /** Optional persistent raw-byte cache. Every hit is checked against the manifest. */
    cache?: Cache;
    fetcher?: typeof fetch;
}

export interface AirAssetPack {
    readonly assets: readonly AirGameAsset[];
    /** Returns a private copy so cached bytes cannot be mutated by consumers. */
    bytes(id: string): Uint8Array;
    release(): void;
}

interface Entry {
    readonly record: AirGameAsset;
    readonly controller: AbortController;
    refs: number;
    data?: Uint8Array;
    promise: Promise<Uint8Array>;
    resolve(data: Uint8Array): void;
    reject(error: unknown): void;
}

const cancelled = () => new DOMException('Asset pack released', 'AbortError');

/** Verified loose-file packs. The byte budget applies to the in-memory cache.
 * Active leases pin their dependency closure; they can temporarily exceed the budget. */
export function createAirAssetPacks(options: AirAssetPackOptions) {
    const { manifest, maxBytes, concurrency = 4, cache, fetcher = fetch } = options;
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || !Number.isSafeInteger(concurrency) || concurrency < 1)
        throw new RangeError('Invalid byte budget or concurrency');
    const base = new URL(options.baseURL, typeof document === 'undefined' ? undefined : document.baseURI);
    if (!base.pathname.endsWith('/')) base.pathname += '/';
    const entries = new Map<string, Entry>();
    const idle = new Set<Entry>();
    const queue: Entry[] = [];
    const leases = new Set<() => void>();
    let used = 0,
        running = 0,
        disposed = false;
    function remove(entry: Entry) {
        if (entries.get(entry.record.id) !== entry) return;
        entries.delete(entry.record.id);
        idle.delete(entry);
        if (entry.data) used -= entry.data.byteLength;
        entry.data = undefined;
    }
    function trim(budget: number) {
        for (const entry of idle) {
            if (used <= budget) break;
            remove(entry);
        }
    }
    async function read(entry: Entry) {
        const { record, controller } = entry;
        const url = new URL(record.path, base);
        url.searchParams.set('v', record.sha256);
        const { signal } = controller;
        if (cache) {
            try {
                const cached = await cache.match(url.href);
                if (cached) return await manifest.verify(record.id, new Uint8Array(await cached.arrayBuffer()));
            } catch {
                // A corrupt entry or an unavailable storage backend falls back to the network.
            }
        }
        if (signal.aborted) throw cancelled();
        const response = await fetcher(url.href, { signal });
        if (!response.ok) throw new Error('Asset ' + record.id + ' returned HTTP ' + response.status);
        const data = await manifest.verify(record.id, new Uint8Array(await response.arrayBuffer()));
        if (signal.aborted) throw cancelled();
        if (cache) await cache.put(url.href, new Response(data.slice().buffer)).catch(() => {});
        return data;
    }
    async function load(entry: Entry) {
        try {
            const data = await read(entry);
            if (entry.controller.signal.aborted) return;
            used += data.byteLength;
            entry.data = data;
            entry.resolve(data);
            trim(maxBytes);
        } catch (error) {
            remove(entry);
            entry.reject(error);
        } finally {
            running--;
            pump();
        }
    }
    function pump() {
        while (!disposed && running < concurrency && queue.length) {
            const entry = queue.shift()!;
            if (entry.controller.signal.aborted) continue;
            running++;
            void load(entry);
        }
    }
    function reserve(record: AirGameAsset) {
        let entry = entries.get(record.id);
        if (!entry) {
            let resolve!: Entry['resolve'], reject!: Entry['reject'];
            const promise = new Promise<Uint8Array>((ok, fail) => {
                resolve = ok;
                reject = fail;
            });
            entry = { record, promise, resolve, reject, controller: new AbortController(), refs: 0 };
            entries.set(record.id, entry);
            queue.push(entry);
        }
        idle.delete(entry);
        entry.refs++;
        return entry;
    }
    async function acquire(ids: readonly string[], signal?: AbortSignal): Promise<AirAssetPack> {
        if (disposed || signal?.aborted) throw cancelled();
        const assets = manifest.order(ids);
        if (!assets.length) throw new Error('A pack requires at least one asset');
        const held = new Map(assets.map((record) => [record.id, reserve(record)]));
        let rejectAbort!: (reason: unknown) => void;
        const aborted = new Promise<never>((_, reject) => {
            rejectAbort = reject;
        });
        function release() {
            if (!leases.delete(release)) return;
            signal?.removeEventListener('abort', release);
            rejectAbort(cancelled());
            for (const entry of held.values()) {
                if (--entry.refs) continue;
                if (entry.data) idle.add(entry);
                else {
                    remove(entry);
                    entry.controller.abort();
                    entry.reject(cancelled());
                }
            }
            held.clear();
            trim(maxBytes);
        }
        leases.add(release);
        signal?.addEventListener('abort', release, { once: true });
        const ready = Promise.all([...held.values()].map((entry) => entry.promise));
        pump();
        try {
            await Promise.race([ready, aborted]);
            if (!leases.has(release)) throw cancelled();
            signal?.removeEventListener('abort', release);
            return {
                assets,
                release,
                bytes(id) {
                    const data = held.get(id)?.data;
                    if (!data) throw new Error('Asset not held: ' + id);
                    return data.slice();
                },
            };
        } catch (error) {
            release();
            throw error;
        }
    }
    return {
        acquire,
        loadPack(name: string, signal?: AbortSignal) {
            return acquire(
                manifest.data.assets.filter((a) => a.pack === name).map((a) => a.id),
                signal,
            );
        },
        get stats() {
            return { bytes: used, maxBytes, leases: leases.size, running, idle: idle.size, entries: entries.size };
        },
        trim() {
            for (const entry of idle) remove(entry);
        },
        dispose() {
            disposed = true;
            for (const release of leases) release();
            queue.length = 0;
            for (const entry of idle) remove(entry);
        },
    };
}
