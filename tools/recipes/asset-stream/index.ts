/** Distance-based activation for verified packs. Call update from the application clock. */
import type { AirAssetPack, createAirAssetPacks } from 'cocosair';

export interface StreamingZone {
    pack: string;
    center: readonly [number, number, number];
    enter: number;
    leave: number;
    /** Prepare resources off scene. Attach synchronously only after the signal is checked. */
    prepare(lease: AirAssetPack, signal: AbortSignal): Promise<{ mount(): void; dispose(): void }>;
}

export function createAssetStream(
    store: ReturnType<typeof createAirAssetPacks>,
    zones: readonly StreamingZone[],
    onError: (zone: StreamingZone, error: unknown) => void,
) {
    const entries = new Map<StreamingZone, { control: AbortController; release?: () => void }>();
    const pending = new Set<Promise<void>>();
    let closed = false;
    const all = [...zones];
    for (const zone of all) {
        if (
            !zone.pack ||
            !zone.center.every(Number.isFinite) ||
            !Number.isFinite(zone.enter) ||
            zone.enter < 0 ||
            !Number.isFinite(zone.leave) ||
            zone.leave <= zone.enter
        )
            throw new RangeError('Expected a finite center and 0 <= enter < leave');
    }
    function unload(zone: StreamingZone) {
        const entry = entries.get(zone);
        if (!entry) return;
        entries.delete(zone);
        entry.control.abort();
        try {
            entry.release?.();
        } catch (error) {
            onError(zone, error);
        }
    }
    async function load(zone: StreamingZone, control: AbortController) {
        let lease: AirAssetPack | undefined;
        let prepared: Awaited<ReturnType<StreamingZone['prepare']>> | undefined;
        let released = false;
        const release = () => {
            if (released) return;
            released = true;
            try {
                prepared?.dispose();
            } finally {
                lease?.release();
            }
        };
        try {
            lease = await store.loadPack(zone.pack, control.signal);
            if (control.signal.aborted) {
                release();
                return;
            }
            prepared = await zone.prepare(lease, control.signal);
            const entry = entries.get(zone);
            if (!entry || entry.control !== control) {
                release();
                return;
            }
            entry.release = release;
            prepared.mount();
        } catch (error) {
            if (control.signal.aborted) {
                if (released) onError(zone, error);
                else release();
                return;
            }
            const entry = entries.get(zone);
            if (entry?.control === control) entries.delete(zone);
            try {
                release();
            } finally {
                onError(zone, error);
            }
        }
    }
    return {
        update(x: number, y: number, z: number) {
            if (closed) throw new Error('Stream disposed');
            if (![x, y, z].every(Number.isFinite)) throw new RangeError('Expected a finite position');
            for (const zone of all) {
                const [cx, cy, cz] = zone.center;
                const distance = Math.hypot(cx - x, cy - y, cz - z);
                if (distance >= zone.leave) unload(zone);
                else if (distance <= zone.enter && !entries.has(zone)) {
                    const control = new AbortController();
                    entries.set(zone, { control });
                    const job = load(zone, control);
                    pending.add(job);
                    job.then(
                        () => pending.delete(job),
                        (error) => {
                            pending.delete(job);
                            onError(zone, error);
                        },
                    );
                }
            }
        },
        get size() {
            return entries.size;
        },
        async dispose() {
            closed = true;
            for (const zone of all) unload(zone);
            await Promise.all([...pending]);
        },
    };
}
