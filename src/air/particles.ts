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
import { Node } from '../cocos/scene-graph/node';
import { director } from '../cocos/game/director';
import { ParticleSystem } from '../cocos/particle/particle-system';
import ShapeModule from '../cocos/particle/emitter/shape-module';
import ColorOvertimeModule from '../cocos/particle/animator/color-overtime';
import SizeOvertimeModule from '../cocos/particle/animator/size-overtime';
import VelocityOvertimeModule from '../cocos/particle/animator/velocity-overtime';
import ForceOvertimeModule from '../cocos/particle/animator/force-overtime';
import LimitVelocityOvertimeModule from '../cocos/particle/animator/limit-velocity-overtime';
import RotationOvertimeModule from '../cocos/particle/animator/rotation-overtime';
import TextureAnimationModule from '../cocos/particle/animator/texture-animation';
import { NoiseModule } from '../cocos/particle/animator/noise-module';
import TrailModule from '../cocos/particle/renderer/trail';
import type { Particle } from '../cocos/particle/particle';
import type { Vec3 } from '../cocos/core/math/vec3';
export { createAirSoftParticleMaterial } from './rendering/soft-particles';

export { ParticleSystem, ShapeModule };
export { CurveRange, GradientRange, Burst, ParticleUtils } from '../cocos/particle';
export { Mode as ParticleCurveMode } from '../cocos/particle/animator/curve-range';
export * from '../cocos/particle/enum';
export { TrailModule };
export {
    ColorOvertimeModule,
    SizeOvertimeModule,
    VelocityOvertimeModule,
    ForceOvertimeModule,
    LimitVelocityOvertimeModule,
    RotationOvertimeModule,
    TextureAnimationModule,
    NoiseModule,
};

export interface AirParticleOptions {
    parent: Node;
    name?: string;
    /** Defaults to CPU. GPU mode uses native analytical simulation, not arbitrary compute. */
    useGPU?: boolean;
    /** Runs on an inactive node, before native onLoad/onEnable. Do not activate the node here. */
    configure?: (system: ParticleSystem) => void;
}

export interface AirParticleForceField {
    /** Center in the component's simulation space. */
    center: Readonly<Pick<Vec3, 'x' | 'y' | 'z'>>;
    /** Positive values attract. Negative values repel. */
    radial: number;
    /** Signed acceleration tangent to the XZ plane. */
    swirl?: number;
    /** Exponential velocity damping per second. */
    drag?: number;
    /** Optional radius with linear falloff. */
    radius?: number;
}

class AirParticleForceModule extends ForceOvertimeModule {
    public field: AirParticleForceField | null = null;
    public curveEnabled = false;
    private dampingStep = -1;
    private damping = 1;

    public override animate(p: Particle, dt: number): void {
        const field = this.field;
        if (!field || this.curveEnabled) super.animate(p, dt);
        if (!field) return;
        const x = field.center.x - p.position.x;
        const y = field.center.y - p.position.y;
        const z = field.center.z - p.position.z;
        const distance = Math.hypot(x, y, z);
        const scale = field.radius === undefined ? 1 : Math.max(0, 1 - distance / field.radius);
        const radial = distance > 1e-6 ? field.radial * dt * scale / distance : 0;
        const horizontal = Math.hypot(x, z);
        const swirl = horizontal > 1e-6 ? (field.swirl ?? 0) * dt * scale / horizontal : 0;
        if (dt !== this.dampingStep) {
            this.dampingStep = dt;
            this.damping = Math.exp(-(field.drag ?? 0) * dt);
        }
        const vx = p.velocity.x;
        const vy = p.velocity.y;
        const vz = p.velocity.z;
        p.velocity.set(vx * this.damping + x * radial + z * swirl,
            vy * this.damping + y * radial, vz * this.damping + z * radial - x * swirl);
        p.ultimateVelocity.x += p.velocity.x - vx;
        p.ultimateVelocity.y += p.velocity.y - vy;
        p.ultimateVelocity.z += p.velocity.z - vz;
    }

    public setField(field: AirParticleForceField | null): void {
        if (!this.field) this.curveEnabled = this.enable;
        this.field = field;
        this.dampingStep = -1;
        this.enable = field !== null || this.curveEnabled;
    }
}

/** Add a spatial force to every live particle in the native CPU simulation. */
export function setAirParticleForceField(system: ParticleSystem, field: AirParticleForceField | null): void {
    const module = system.forceOvertimeModule;
    if (system.renderer.useGPU || !(module instanceof AirParticleForceModule)) {
        throw new Error('[AIR_PARTICLE_FORCE_FIELD] A CPU system from createAirParticleSystem is required.');
    }
    if (field) {
        const { center, radial, swirl = 0, drag = 0, radius } = field;
        if (!center || ![center.x, center.y, center.z, radial, swirl, drag].every(Number.isFinite) ||
            drag < 0 || (radius !== undefined && (!Number.isFinite(radius) || radius <= 0))) {
            throw new Error('[AIR_PARTICLE_FORCE_FIELD] Use finite coefficients, nonnegative drag and a positive radius.');
        }
        module.setField({ center: { x: center.x, y: center.y, z: center.z }, radial, swirl, drag, radius });
    } else {
        module.setField(null);
    }
}

/** Create and configure the native component without editor-serialized module objects. */
export function createAirParticleSystem(options: AirParticleOptions): ParticleSystem {
    if (!director.root) throw new Error('[AIR_PARTICLE_NOT_READY] Call createAirApp() before creating particles.');
    if (!options.parent.isValid) throw new Error('[AIR_PARTICLE_PARENT] A valid parent Node is required.');
    const node = new Node(options.name ?? 'Particles');
    node.active = false;
    const system = node.addComponent(ParticleSystem);
    try {
        system.shapeModule = new ShapeModule();
        system.colorOverLifetimeModule = new ColorOvertimeModule();
        system.sizeOvertimeModule = new SizeOvertimeModule();
        system.velocityOvertimeModule = new VelocityOvertimeModule();
        system.forceOvertimeModule = new AirParticleForceModule();
        system.limitVelocityOvertimeModule = new LimitVelocityOvertimeModule();
        system.rotationOvertimeModule = new RotationOvertimeModule();
        system.textureAnimationModule = new TextureAnimationModule();
        system.noiseModule = new NoiseModule();
        system.trailModule = new TrailModule();
        // Native modules normally obtain these non-zero defaults from serialized assets.
        system.startSizeY.constant = system.startSizeZ.constant = 1;
        system.sizeOvertimeModule.size.constant = 1;
        system.sizeOvertimeModule.x.constant =
            system.sizeOvertimeModule.y.constant =
            system.sizeOvertimeModule.z.constant =
                1;
        system.velocityOvertimeModule.speedModifier.constant = 1;
        system.textureAnimationModule.numTilesX = system.textureAnimationModule.numTilesY = 1;
        system.trailModule.lifeTime.constant = system.trailModule.widthRatio.constant = 1;
        system.renderer.useGPU = options.useGPU ?? false;
        if (options.useGPU && !system.renderer.useGPU) {
            throw new Error('[AIR_PARTICLE_GPU_UNSUPPORTED] Native GPU particles are unavailable on this device.');
        }
        options.configure?.(system);
        if (
            system.renderer.useGPU &&
            (system.trailModule?.enable || system.noiseModule?.enable || system.limitVelocityOvertimeModule?.enable)
        ) {
            throw new Error('[AIR_PARTICLE_GPU_MODULE] Trails, noise and velocity limiting require CPU particles.');
        }
        if (node.active || node.parent) {
            throw new Error('[AIR_PARTICLE_CONFIGURATION] configure must leave the node inactive and unparented.');
        }
        options.parent.addChild(node);
        node.active = true;
        return system;
    } catch (error) {
        node.destroy();
        throw error;
    }
}
