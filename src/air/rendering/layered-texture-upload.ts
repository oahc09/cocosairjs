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

import {BufferTextureCopy, Format, FormatSize, TextureType, formatAlignment} from '../../cocos/gfx/base/define';

interface Target {
    type: TextureType; format: Format; width: number; height: number; depth: number;
    mipLevel: number; arrayLayer: number;
}

const integer = (v: number, min = 0): boolean => Number.isSafeInteger(v) && v >= min;
const mip = (dimension: number, level: number): number => Math.max(1, Math.floor(dimension / (2 ** level)));

function invalid (kind: string, region: number): never {
    throw new RangeError(`TEXTURE_UPLOAD_${kind}: region ${region}`);
}

/** Preflight the complete batch before binding or mutating a native texture. Strides
 * are in texels; offsets/limits are relative to the provided view, not its buffer. */
export function validateLayeredTextureUploads (buffers: readonly ArrayBufferView[], target: Target,
    regions: readonly BufferTextureCopy[]): void {
    const is3D = target.type === TextureType.TEX3D;
    if (!is3D && target.type !== TextureType.TEX2D_ARRAY) { return; }
    const block = formatAlignment(target.format);
    let index = 0;
    for (let i = 0; i < regions.length; i++) {
        const r = regions[i];
        const {mipLevel: level, baseArrayLayer: base, layerCount: layers} = r.texSubres;
        const {width: w, height: h, depth: d} = r.texExtent;
        const {x, y, z} = r.texOffset;
        if (!integer(level) || level >= target.mipLevel || !integer(x) || !integer(y) || !integer(z)
            || !integer(w, 1) || !integer(h, 1) || !integer(d, 1) || !integer(base) || !integer(layers, 1)) {
            invalid('RANGE', i);
        }
        const mw = mip(target.width, level); const mh = mip(target.height, level);
        if (x + w > mw || y + h > mh || (is3D
            ? base !== 0 || layers !== 1 || z + d > mip(target.depth, level)
            : z !== 0 || d !== 1 || base + layers > target.arrayLayer)) { invalid('BOUNDS', i); }
        if (x % block.width || y % block.height || (w % block.width && x + w !== mw)
            || (h % block.height && y + h !== mh)) { invalid('BLOCK', i); }
        if (!integer(r.buffOffset) || !integer(r.buffStride) || !integer(r.buffTexHeight)
            || (r.buffStride && (r.buffStride < w || r.buffStride % block.width))
            || (r.buffTexHeight && (r.buffTexHeight < h || r.buffTexHeight % block.height))) {
            invalid('LAYOUT', i);
        }
        const row = FormatSize(target.format, r.buffStride || w, 1, 1);
        const rows = Math.ceil(h / block.height);
        const imageRows = Math.ceil((r.buffTexHeight || h) / block.height);
        const last = FormatSize(target.format, w, 1, 1);
        const required = r.buffOffset + row * ((d - 1) * imageRows + rows - 1) + last;
        if (!integer(required, 1) || !row || !last) { invalid('SIZE', i); }
        // An array takes one source per slice; a volume takes one strided source.
        for (let end = index + layers; index < end; index++) {
            const view = buffers[index];
            if (!view || required > view.byteLength) { invalid('SOURCE', i); }
        }
    }
    if (index !== buffers.length) { invalid('COUNT', regions.length); }
}
