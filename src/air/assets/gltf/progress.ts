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
/** Public loader option/progress contracts, shared by loader.ts and parser-context.ts. */
import type { GLTFDracoDecoder, GLTFKTX2Transcoder, GLTFMeshoptDecoder } from './decoder/types';

export interface GLTFLoadProgress {
    phase: 'container' | 'dependencies' | 'decode' | 'textures' | 'objects';
    loaded: number;
    total: number;
    url?: string;
}

/** Network policy only: does not control native Asset or parser caches. */
export interface AirRequestPolicy {
    /** Browser scheduling hint; unsupported browsers use their normal scheduling. */
    priority?: 'high' | 'low' | 'auto';
    httpCache?: RequestCache;
    credentials?: RequestCredentials;
    /** Replaces inherited headers. Sent only to the main document origin; redirects fail closed. */
    headers?: HeadersInit;
}

export interface GLTFLoaderOptions {
    /** Defined fields override global defaults; undefined fields inherit them. */
    request?: AirRequestPolicy;
    signal?: AbortSignal;
    /** Direct GLTFLoader instance experiment, off by default and unavailable through the native asset cache.
     * Equivalent glTF indices may share one mutable Texture2D (including name, sampler and destruction).
     */
    experimentalTextureDeduplication?: boolean;
    /** Explicit direct-loader opt-in: primary directional light GGX multiple-scattering. Does not modify IBL or the native URL-only cache. */
    directGGXMultiscatter?: boolean;
    /** Explicit direct-loader opt-in for ordinary global cube IBL GGX multiple scattering.
     * Reuses diffuse irradiance when present, otherwise approximates it with the coarsest environment mip.
     * Does not modify direct lighting, reflection-probe/planar sampling or the native URL-only cache.
     */
    iblGGXMultiscatter?: boolean;
    dracoDecoder?: GLTFDracoDecoder;
    meshoptDecoder?: GLTFMeshoptDecoder;
    ktx2Transcoder?: GLTFKTX2Transcoder;
    onProgress?: (progress: GLTFLoadProgress) => void;
}
