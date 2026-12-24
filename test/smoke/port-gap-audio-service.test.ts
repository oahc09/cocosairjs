import { AudioService, Scene } from '../../src';

describe('PG-05 audio channel validation', () => {
    test('volume changes without a loaded channel and rejects invalid values before mutation', () => {
        const service = new AudioService(new Scene('Audio validation'));
        service.stopBgm();
        expect(service.bgmState()).toBeNull();
        service.setBgmVolume(0.25);
        expect(service.bgmVolume).toBe(0.25);
        for (const value of [NaN, Infinity, -1, 1.01]) {
            expect(() => service.setBgmVolume(value)).toThrow();
            try {
                service.setBgmVolume(value);
            } catch (error) {
                expect(error.code).toBe('AIR_E_AUDIO_VOLUME');
            }
            expect(service.bgmVolume).toBe(0.25);
        }
        service.dispose();
    });
});

describe('commercial audio scene ownership', () => {
    test('switch cancels pending other BGM sources and avoids replaying an active channel', () => {
        const service = new AudioService(new Scene('Audio switch'));
        const a = { playing: false, pause: jest.fn(), play: jest.fn(), loop: false };
        const b = { playing: true, pause: jest.fn(), play: jest.fn(), loop: false };
        const internals = service as unknown as {
            _sources: Map<string, typeof a>;
            _clips: Map<string, object>;
        };
        internals._sources.set('a', a);
        internals._sources.set('b', b);
        internals._clips.set('b', {});
        service.playBgm('b');
        expect(a.pause).toHaveBeenCalledTimes(1);
        expect(b.play).not.toHaveBeenCalled();
        expect(service.bgmId).toBe('b');
    });

    test('scope cleanup tolerates already-detached audio nodes and is repeatable', () => {
        const service = new AudioService(new Scene('Audio cleanup'));
        const detached = { node: null, stop: jest.fn() };
        const internals = service as unknown as {
            _sources: Map<string, typeof detached>;
            _sfxVoices: Set<{ source: typeof detached; timeout: ReturnType<typeof setTimeout> }>;
        };
        internals._sources.set('bgm', detached);
        internals._sfxVoices.add({ source: detached, timeout: setTimeout(() => {}, 60000) });
        expect(() => service.dispose()).not.toThrow();
        expect(service.sfxActive).toBe(0);
        expect(service.bgmState()).toBeNull();
        expect(() => service.dispose()).not.toThrow();
    });
});
