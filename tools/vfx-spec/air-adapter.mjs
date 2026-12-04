import { validateAirVfxSpec } from './index.mjs';

function authoringOffset(seed, id, amplitude) {
    let hash = seed ^ 0x811c9dc5;
    for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193);
    hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
    hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
    return ((((hash ^ (hash >>> 16)) >>> 0) / 2 ** 32) * 2 - 1) * amplitude;
}

// Call with compiled JSON from an application-owned catalog, using the existing preflightEffects tool.
export function checkAirVfxEffects(spec, catalog, preflightEffects) {
    const report = validateAirVfxSpec(spec);
    if (!report.ok) throw new TypeError(JSON.stringify(report.issues));
    const effects = report.effects.map((id) => {
        if (!catalog.has(id)) throw Error('Missing compiled Effect JSON: ' + id);
        return catalog.get(id);
    });
    const shader = preflightEffects(
        effects,
        effects.map((_, effectIndex) => ({ effectIndex })),
    );
    if (shader.status !== 'passed')
        throw Error('Effect JSON preflight did not pass: ' + JSON.stringify(shader.diagnostics));
    return shader;
}

// Source recipe: engine objects and materials are owned/requested explicitly by the host, not by JSON.
export function attachAirVfxSpec(C, spec, { scene, session, channels, materials = new Map() }) {
    const report = validateAirVfxSpec(spec);
    if (!report.ok) throw new TypeError(JSON.stringify(report.issues));
    if (!session?.active || C.director.getScene() !== scene)
        throw Error('AirVfxSpec requires a live session and scene');

    const entries = [],
        bindings = Object.create(null),
        seen = new Set();
    for (const effect of report.effects) {
        if (!materials.has(effect) || !materials.get(effect))
            throw Error('Effect requires a preflighted host material: ' + effect);
    }
    for (const layer of spec.layers) {
        if (layer.kind !== 'motion') continue;
        for (const { target, keys } of layer.curves) {
            const channel = channels.get(target);
            if (typeof channel?.read !== 'function' || typeof channel?.write !== 'function') {
                throw Error('Missing host motion channel: ' + target);
            }
            if (seen.has(channel)) throw Error('Cannot alias a host channel: ' + target);
            seen.add(channel);
            bindings[target] = channel;
            for (let i = 1; i < keys.length; i++) {
                const from = keys[i - 1],
                    to = keys[i];
                entries.push({
                    channel: target,
                    at: from.time,
                    duration: to.time - from.time,
                    from: from.value,
                    to: to.value,
                    ease: to.ease,
                });
            }
        }
    }
    // Keep scalar playback duration consistent with the authoring duration even if its final key is early.
    if (entries.length) entries.push({ label: 'vfxEnd', at: spec.duration });

    const particles = [];
    let timeline,
        driver,
        unregister,
        unlisten,
        disposed = false;
    const token = session.token();
    const dispose = () => {
        if (disposed) return;
        disposed = true;
        unregister?.();
        unlisten?.();
        if (driver) driver.dispose();
        else timeline?.dispose();
        for (const particle of particles) if (C.isValid(particle.node, true)) particle.node.destroy();
        particles.length = 0;
    };
    try {
        if (entries.length) timeline = C.createAirMotionTimeline(entries, bindings);
        for (const layer of spec.layers) {
            if (layer.kind !== 'particles') continue;
            const expectedGPU = layer.backend === 'gpu';
            const system = C.createAirParticleSystem({
                parent: scene,
                name: 'AirVfx:' + layer.id,
                useGPU: expectedGPU,
                configure(p) {
                    p.node.setPosition(authoringOffset(spec.seed, layer.id, layer.offset ?? 0), 0, 0);
                    p.playOnAwake = false;
                    p.loop = false;
                    p.duration = spec.duration;
                    p.capacity = layer.capacity;
                    p.rateOverTime.constant = layer.rate;
                    p.startLifetime.constant = layer.lifetime;
                    p.startSizeX.constant = layer.size;
                    p.startSpeed.constant = layer.speed;
                    if (layer.trail) {
                        p.trailModule.lifeTime.constant = layer.trail.lifetime;
                        p.trailModule.widthRatio.constant = layer.trail.width;
                        p.trailModule.enable = true;
                    }
                    if (layer.effect) p.setSharedMaterial(materials.get(layer.effect), 0);
                },
            });
            particles.push(system);
            if (system.renderer.useGPU !== expectedGPU) throw Error('Native particle backend mismatch: ' + layer.id);
        }
        if (timeline) {
            driver = C.attachAirMotionDriver(scene, session);
            driver.setTimeline(timeline);
        }
        unregister = session.own(dispose, 'air-vfx-spec');
        unlisten = session.onChange(() => {
            if (!token.isCurrent()) dispose();
        });
    } catch (error) {
        dispose();
        throw error;
    }

    const live = () => {
        if (disposed) throw Error('AirVfxSpec handle is disposed');
    };
    return {
        restart() {
            live();
            timeline?.seek(0);
            timeline?.play();
            for (const p of particles) {
                p.stop();
                p.play();
            }
        },
        pause() {
            live();
            timeline?.pause();
            for (const p of particles) if (p.isPlaying) p.pause();
        },
        resume() {
            live();
            if (timeline && timeline.time < timeline.duration) timeline.play();
            for (const p of particles) if (p.isPaused) p.play();
        },
        seekMotion(seconds) {
            live();
            if (!timeline) throw Error('This spec has no motion tracks');
            timeline.seek(seconds);
        },
        dispose,
    };
}
