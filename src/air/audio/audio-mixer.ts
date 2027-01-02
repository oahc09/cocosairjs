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
/** Business channel gain policy. AudioService applies it to native AudioSources. */
export const AIR_AUDIO_BUSES = Object.freeze(['master', 'music', 'sfx', 'voice', 'ui', 'ambient'] as const);
export type AirAudioBus = typeof AIR_AUDIO_BUSES[number];
export type AirAudioChildBus = Exclude<AirAudioBus, 'master'>;
export type AirAudioSoundBus = Exclude<AirAudioChildBus, 'music'>;

export interface AirAudioBusState { readonly volume: number; readonly muted: boolean; }
export interface AirAudioMixerSnapshot {
    readonly version: 1;
    readonly buses: Readonly<Record<AirAudioBus, AirAudioBusState>>;
}
export interface AirAudioMixerStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}
type Fade = { from: number; to: number; duration: number; elapsed: number };

function validateBus(bus: AirAudioBus): void {
    if (!AIR_AUDIO_BUSES.includes(bus)) throw new RangeError('unknown audio bus: ' + bus);
}
function validateGain(value: number): void {
    if (!Number.isFinite(value) || value < 0 || value > 1) throw Object.assign(new RangeError('audio volume must be finite and in [0,1]'), { code: 'AIR_E_AUDIO_VOLUME' });
}

/** Deterministic, explicit-time volume/mute/fade policy with versioned persistence. */
export class AudioMixer {
    private readonly buses = new Map<AirAudioBus, AirAudioBusState>(AIR_AUDIO_BUSES.map(bus => [bus, Object.freeze({ volume: 1, muted: false })]));
    private readonly fades = new Map<AirAudioBus, Fade>();
    private readonly listeners = new Set<() => void>();

    get(bus: AirAudioBus): AirAudioBusState {
        validateBus(bus);
        return this.buses.get(bus)!;
    }
    gain(bus: AirAudioChildBus): number {
        if ((bus as AirAudioBus) === 'master') throw new RangeError('master is not a child bus');
        const master = this.get('master');
        const channel = this.get(bus);
        return master.muted || channel.muted ? 0 : master.volume * channel.volume;
    }
    private publish(): void {
        for (const listener of [...this.listeners]) listener();
    }
    onChange(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    }
    setVolume(bus: AirAudioBus, volume: number): void {
        validateGain(volume);
        const previous = this.get(bus);
        this.fades.delete(bus);
        if (volume === previous.volume) return;
        this.buses.set(bus, Object.freeze({ volume, muted: previous.muted }));
        this.publish();
    }
    setMuted(bus: AirAudioBus, muted: boolean): void {
        if (typeof muted !== 'boolean') throw new TypeError('mute must be boolean');
        const previous = this.get(bus);
        if (muted === previous.muted) return;
        this.buses.set(bus, Object.freeze({ volume: previous.volume, muted }));
        this.publish();
    }
    fade(bus: AirAudioBus, to: number, durationSeconds: number): void {
        validateGain(to);
        const from = this.get(bus).volume;
        if (!Number.isFinite(durationSeconds) || durationSeconds < 0) throw new RangeError('invalid fade duration');
        if (durationSeconds === 0) { this.setVolume(bus, to); return; }
        this.fades.set(bus, { from, to, duration: durationSeconds, elapsed: 0 });
    }
    advance(deltaSeconds: number): void {
        if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) throw new RangeError('invalid mixer delta');
        let changed = false;
        for (const [bus, fade] of this.fades) {
            fade.elapsed = Math.min(fade.duration, fade.elapsed + deltaSeconds);
            const complete = fade.elapsed >= fade.duration;
            const volume = complete ? fade.to : fade.from + (fade.to - fade.from) * fade.elapsed / fade.duration;
            const current = this.get(bus);
            if (volume !== current.volume) {
                this.buses.set(bus, Object.freeze({ volume, muted: current.muted }));
                changed = true;
            }
            if (complete) this.fades.delete(bus);
        }
        if (changed) this.publish();
    }
    snapshot(): AirAudioMixerSnapshot {
        const buses = Object.create(null) as Record<AirAudioBus, AirAudioBusState>;
        for (const bus of AIR_AUDIO_BUSES) buses[bus] = this.get(bus);
        return Object.freeze({ version: 1, buses: Object.freeze(buses) });
    }
    restore(snapshot: unknown): void {
        const value = snapshot as Partial<AirAudioMixerSnapshot>;
        if (!value || value.version !== 1 || !value.buses || typeof value.buses !== 'object') throw new Error('unsupported mixer snapshot');
        const next = new Map<AirAudioBus, AirAudioBusState>();
        for (const bus of AIR_AUDIO_BUSES) {
            const channel = value.buses[bus];
            if (!channel || typeof channel.muted !== 'boolean') throw new Error('invalid mixer bus: ' + bus);
            validateGain(channel.volume);
            next.set(bus, Object.freeze({ volume: channel.volume, muted: channel.muted }));
        }
        // Do not change any live channel until the whole snapshot is valid.
        this.fades.clear();
        for (const [bus, channel] of next) this.buses.set(bus, channel);
        this.publish();
    }
    save(storage: AirAudioMixerStorage, key: string): void {
        storage.setItem(key, JSON.stringify(this.snapshot()));
    }
    load(storage: AirAudioMixerStorage, key: string): boolean {
        const data = storage.getItem(key);
        if (data === null) return false;
        this.restore(JSON.parse(data));
        return true;
    }
}
