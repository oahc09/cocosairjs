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
import { createGLTFMaterial } from '../assets/gltf/material';
import { createMaterialFeatures, physicalScalars } from '../assets/gltf/material/features';
import { transmissionPipelineAvailable } from '../assets/gltf/material/transmission-capability';
import type { Texture2D } from '../../cocos/asset/assets/texture-2d';
import type { Material } from '../../cocos/asset/assets/material';
import { validateAirTextureColorContract } from './color-contract';

export interface AirPhysicalMaterialOptions {
    /** Factors use linear RGB. Texture RGB is sRGB encoded in a linear GPU format. */
    color?: readonly [number, number, number];
    baseMap?: Texture2D;
    normalMap?: Texture2D;
    metallicRoughnessMap?: Texture2D;
    metallic?: number;
    roughness?: number;
    clearcoat?: number;
    coatRoughness?: number;
    sheen?: readonly [number, number, number];
    sheenRoughness?: number;
    iridescence?: number;
    transmission?: number;
    ior?: number;
    doubleSided?: boolean;
}

/** Use the same physical shading and channel conventions as a loaded glTF primitive. */
export function createAirPhysicalMaterial(options: AirPhysicalMaterialOptions = {}): Material {
    const {
        color = [1, 1, 1],
        metallic = 0,
        roughness = 0.5,
        clearcoat = 0,
        coatRoughness = 0.1,
        sheen = [0, 0, 0],
        sheenRoughness = 0.5,
        iridescence = 0,
        transmission = 0,
        ior = 1.5,
        doubleSided = false,
    } = options;
    if (
        color.length !== 3 ||
        sheen.length !== 3 ||
        ![
            ...color,
            ...sheen,
            metallic,
            roughness,
            clearcoat,
            coatRoughness,
            sheenRoughness,
            iridescence,
            transmission,
        ].every((value) => Number.isFinite(value) && value >= 0 && value <= 1)
    )
        throw new RangeError('Expected linear RGB and physical factors in [0,1]');
    if (!Number.isFinite(ior) || ior < 1) throw new RangeError('Expected ior >= 1');
    if (transmission > 0 && !transmissionPipelineAvailable().available)
        throw new Error('Transmission requires the supported forward capture pipeline');
    const textures: Texture2D[] = [];
    function map(texture: Texture2D | undefined, color = false) {
        if (!texture) return undefined;
        if (!texture.isValid) throw new Error('Invalid physical material texture');
        validateAirTextureColorContract({
            format: texture.getPixelFormat(),
            usage: color ? 'color' : 'linear-data',
            decode: color ? 'shader-srgb' : 'none',
        });
        return { index: textures.push(texture) - 1 };
    }
    const features = createMaterialFeatures(0, {
        doubleSided,
        pbrMetallicRoughness: {
            baseColorFactor: [...color, 1],
            metallicFactor: metallic,
            roughnessFactor: roughness,
            baseColorTexture: map(options.baseMap, true),
            metallicRoughnessTexture: map(options.metallicRoughnessMap),
        },
        normalTexture: map(options.normalMap),
    });
    const physical = physicalScalars(features);
    physical.ior = ior;
    if (clearcoat) physical.clearcoat = { factor: clearcoat, roughness: coatRoughness, normalScale: 1 };
    if (sheen.some((v) => v > 0)) physical.sheen = { color: [...sheen], roughness: sheenRoughness };
    if (iridescence) physical.iridescence = { factor: iridescence, ior: 1.3, thicknessMin: 100, thicknessMax: 400 };
    if (transmission) physical.transmission = { factor: transmission };
    return createGLTFMaterial(features, textures, false);
}
