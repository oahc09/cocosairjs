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
import { Texture2D } from '../../cocos/asset/assets/texture-2d';
import { Node } from '../../cocos/scene-graph/node';
import { Color } from '../../cocos/core/math/color';
import { Vec3 } from '../../cocos/core/math/vec3';
import { director } from '../../cocos/game/director';
import { API } from '../../cocos/gfx';
import type { AirApp } from '../app';
import { airBootstrapRegistry } from '../app-config';
import {
    createAirParticleSystem,
    ParticleShapeType,
    ParticleSpace,
    ParticleRenderMode,
    ParticleCurveMode,
} from '../particles';
import type { ParticleSystem } from '../particles';
import { volumeError, volumeNumber } from './volumetric-particle-contract';
import type { AirVolumeProfile } from './volumetric-particle-contract';

export interface AirVolumeBillboardOptions {
    parent: Node;
    profile?: AirVolumeProfile;
    /** CPU caps are deliberately lower than native volume counts. */
    count?: number;
    position?: readonly [number, number, number];
}
export interface AirVolumeBillboardFallback {
    readonly kind: 'billboard-2d';
    readonly opticalDepth: false;
    readonly selfShadow: false;
    readonly maxCount: number;
    readonly system: ParticleSystem;
    pause(): void;
    resume(): void;
    reset(): void;
    dispose(): void;
}
/** The existing native CPU camera-facing quads are a visual fallback only. This is not
 * volumetric integration, GPU simulation, deterministic reset, or depth-aware smoke shadowing. */
export function createAirVolumetricParticleFallback(
    app: AirApp,
    options: AirVolumeBillboardOptions,
): AirVolumeBillboardFallback {
    const reg = airBootstrapRegistry();
    if (
        reg.app !== app ||
        reg.status !== 'ready' ||
        director.root?.device.gfxAPI !== API.WEBGL2 ||
        app.contextHealth.snapshot().state !== 'healthy'
    )
        volumeError('AIR_E_VOLUME_DEVICE', 'Billboard fallback requires the active WebGL2 AIR app');
    if (!(options?.parent instanceof Node) || !options.parent.isValid)
        volumeError('AIR_E_VOLUME_OPTION', 'provide a live parent Node');
    const count = volumeNumber(options.count ?? 512, 1, 4096, 'fallback count', true),
        profile = options.profile ?? 'smoke';
    if (!['smoke', 'fire', 'fog'].includes(profile)) volumeError('AIR_E_VOLUME_OPTION', 'unknown fallback profile');
    const pos = options.position ?? [0, 0, 0];
    if (!Array.isArray(pos) || pos.length !== 3 || !pos.every(Number.isFinite))
        volumeError('AIR_E_VOLUME_OPTION', 'fallback position must be finite XYZ');
    // An authored radial alpha sprite prevents screen-aligned opaque squares.
    // Cocos native cone emission points along local -Z (shape-module.ts).
    const texture = new Texture2D();
    const n = 64,
        data = new Uint8Array(n * n * 4);
    for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++) {
            const r = Math.hypot(((x + 0.5) * 2) / n - 1, ((y + 0.5) * 2) / n - 1),
                t = Math.max(0, 1 - r * r);
            const i = (y * n + x) * 4;
            data[i] = data[i + 1] = data[i + 2] = 255;
            data[i + 3] = Math.round(t * t * t * 255);
        }
    texture.name = 'AIR soft volume billboard';
    let system: ParticleSystem;
    try {
        texture.reset({ width: n, height: n, format: Texture2D.PixelFormat.RGBA8888, mipmapLevel: 1 });
        texture.setFilters(Texture2D.Filter.LINEAR, Texture2D.Filter.LINEAR);
        texture.setWrapMode(Texture2D.WrapMode.CLAMP_TO_EDGE, Texture2D.WrapMode.CLAMP_TO_EDGE);
        texture.uploadData(data);
        system = createAirParticleSystem({
            parent: options.parent,
            name: 'AIR ' + profile + ' billboard-2d fallback',
            useGPU: false,
            configure(p) {
                p.node.setPosition(new Vec3(...pos));
                p.node.setRotationFromEuler(90, 0, 0);
                p.capacity = count;
                p.startLifetime.constant = profile === 'fog' ? 5 : profile === 'fire' ? 1.8 : 3.5;
                p.rateOverTime.constant = count / p.startLifetime.constant;
                p.startSpeed.constant = profile === 'fog' ? 0.14 : profile === 'fire' ? 1.25 : 0.55;
                p.startSizeX.constant = profile === 'fog' ? 0.45 : profile === 'fire' ? 0.2 : 0.34;
                p.startColor.color = profile === 'fire' ? new Color(255, 127, 38, 150) : new Color(153, 172, 190, 75);
                p.simulationSpace = ParticleSpace.World;
                p.renderer.renderMode = ParticleRenderMode.Billboard;
                p.renderer.mainTexture = texture;
                p.shapeModule!.enable = true;
                p.shapeModule!.shapeType = profile === 'fog' ? ParticleShapeType.Sphere : ParticleShapeType.Cone;
                p.shapeModule!.radius = profile === 'fog' ? 0.8 : 0.32;
                p.shapeModule!.angle = 22;
                const size = p.sizeOvertimeModule!;
                size.enable = true;
                size.size.mode = ParticleCurveMode.Curve;
                size.size.spline.assignSorted([
                    [0, { value: 0.5 }],
                    [0.35, { value: 1 }],
                    [1, { value: profile === 'fire' ? 0.1 : 2.5 }],
                ]);
            },
        });
    } catch (error) {
        texture.destroy();
        throw error;
    }
    let disposed = false,
        stopScope: (() => void) | undefined,
        stopHealth: (() => void) | undefined;
    const dispose = () => {
        if (disposed) return;
        disposed = true;
        stopScope?.();
        stopHealth?.();
        if (system.isValid) {
            system.stop();
            system.node.active = false;
            system.node.destroy();
        }
        texture.destroy();
    };
    const alive = () => {
        if (disposed || !system.isValid) volumeError('AIR_E_VOLUME_DISPOSED', 'fallback was disposed');
    };
    try {
        stopScope = app.session?.own(dispose, 'AIR billboard volume fallback');
        stopHealth = app.contextHealth.onChange((s) => {
            if (s.state !== 'healthy') dispose();
        });
        system.play();
        return Object.freeze({
            kind: 'billboard-2d',
            opticalDepth: false,
            selfShadow: false,
            maxCount: count,
            system,
            pause() {
                alive();
                system.pause();
            },
            resume() {
                alive();
                system.play();
            },
            reset() {
                alive();
                system.stop();
                system.play();
            },
            dispose,
        });
    } catch (e) {
        dispose();
        throw e;
    }
}
