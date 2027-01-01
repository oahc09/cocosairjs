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

import type { Material, MaterialPropertyFull } from '../../cocos/asset/assets/material';
import type { Camera } from '../../cocos/render-scene/scene/camera';
import type { DescriptorSet } from '../../cocos/gfx';
import type { Pass } from '../../cocos/render-scene/core/pass';
import type { SubModel } from '../../cocos/render-scene/scene/submodel';

/**
 * Scene-color captures use the ordinary native draw queues. The restriction
 * belongs to the actual scene-color capture camera, never to every camera
 * in the scene or to a shared material asset.
 */
const sceneColorCameras = new WeakSet<Camera>();

/** @internal The capture component owns this marker; camera pooling cannot
 * inherit it after disable/destroy. */
export function setAirTransmissionCaptureCamera(camera: Camera | null | undefined, active: boolean): void {
    if (!camera) return;
    if (active) sceneColorCameras.add(camera);
    else sceneColorCameras.delete(camera);
}

/** @internal */
export function isAirTransmissionCaptureCamera(camera: Camera): boolean {
    return sceneColorCameras.has(camera);
}

/** @internal Classification by actual submodel passes. Pass zero is the
 * base surface (the engine's forward-add queue uses the same convention).
 * An opaque surface's additive/planar-shadow pass may blend; that does NOT
 * classify its base surface as translucent. */
export function excludeAirTransmissionCaptureSubModel(subModel: SubModel): boolean {
    const passes = subModel.passes;
    return !!passes[0]?.blendState.targets[0]?.blend || passes.some((pass) => !!pass.defines.USE_AIR_TRANSMISSION);
}

/** Main-view binding is scoped to actual native draw recording, not render-graph
 * construction, which may build several views before executing any of them.
 * The capture currently supports immediate WebGL2 only. */
type MainViewBinder = () => (() => void) | undefined;
const mainViewBinders = new WeakMap<Camera, MainViewBinder>();

export function setAirTransmissionMainViewBinder(camera: Camera | null | undefined, binder?: MainViewBinder): void {
    if (!camera) return;
    if (binder) mainViewBinders.set(camera, binder);
    else mainViewBinders.delete(camera);
}

/** @internal Prepared graph recipes cannot include late main-view rebinding. */
export function hasAirTransmissionMainViewBinder(camera: Camera | null | undefined): boolean {
    return !!camera && mainViewBinders.has(camera);
}

export function beginAirTransmissionMainView(camera: Camera | null): (() => void) | undefined {
    return camera ? mainViewBinders.get(camera)?.() : undefined;
}

// Only actual Custom scene recording enters this scope; shadow/probe and
// camera graph construction never bind a private transmission descriptor.
type ViewDescriptorResolver = (pass: Pass) => DescriptorSet;
let activeViewDescriptor: ViewDescriptorResolver | undefined;

export function beginAirTransmissionDescriptorScope(resolver: ViewDescriptorResolver): () => void {
    const before = activeViewDescriptor;
    activeViewDescriptor = resolver;
    return () => { activeViewDescriptor = before; };
}
export function resolveAirTransmissionDrawDescriptor(pass: Pass): DescriptorSet {
    return activeViewDescriptor && pass.defines.USE_AIR_TRANSMISSION
        ? activeViewDescriptor(pass) : pass.descriptorSet;
}

// The renderer needs to expose the live binding through Material.getProperty,
// but a camera-owned temporary binding is not an authored material property.
// Capture the originals per native propertyIndex and substitute them only when
// copying the exact borrowed value. This also covers MaterialInstance.copy,
// whose parent may currently be a live transmitting renderer.
type TransmissionProperty = 'cc_sceneColorTex' | 'airSceneColorInfo' | 'airTransmissionOptics';
type CopyValue = MaterialPropertyFull | MaterialPropertyFull[];
interface RuntimeTransmissionProperty {
    readonly authored: Map<number, CopyValue>;
    borrowed: CopyValue;
}
const runtimeTransmissionProperties = new WeakMap<Material, Map<TransmissionProperty, RuntimeTransmissionProperty>>();

/** @internal Capture-only write; ordinary user setProperty calls are unchanged. */
export function setAirTransmissionRuntimeProperty(material: Material, property: TransmissionProperty, value: CopyValue): void {
    let entries = runtimeTransmissionProperties.get(material);
    let entry = entries?.get(property);
    if (!entry) {
        const authored = new Map<number, CopyValue>();
        material.passes.forEach((pass, i) => {
            authored.set(pass.propertyIndex, material.getProperty(property, i) as CopyValue);
        });
        entry = { authored, borrowed: value };
    }
    material.setProperty(property, value);
    entry.borrowed = value;
    if (!entries) runtimeTransmissionProperties.set(material, entries = new Map());
    entries.set(property, entry);
}

/** @internal Substitute author values only in a newly copied property row.
 * Explicitly changed properties which no longer equal the borrowed value
 * must keep ordinary Material.copy semantics. Null resets the default
 * (including inherited bindings of a MaterialInstance). */
export function restoreAirTransmissionCopiedProperties(
    source: Material,
    propertyIndex: number,
    copied: Record<string, CopyValue>,
): void {
    const entries = runtimeTransmissionProperties.get(source);
    if (!entries) return;
    for (const [property, entry] of entries) {
        if (Object.prototype.hasOwnProperty.call(copied, property) && copied[property] === entry.borrowed
            && entry.authored.has(propertyIndex)) {
            copied[property] = entry.authored.get(propertyIndex)!;
        }
    }
}

/** @internal Release the capture's copy provenance when its bindings retire. */
export function clearAirTransmissionRuntimeProperties(material: Material): void {
    runtimeTransmissionProperties.delete(material);
}
