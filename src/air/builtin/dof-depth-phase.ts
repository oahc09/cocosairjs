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

// Keep the frozen material layout. CoC does not use the texel-size uniform;
// the opt-in post-TAA path uses its xy for the source-raster UV offset.
const EFFECT = 'pipeline/post-process/dof';
const PROGRAM = EFFECT + '|dof-vs|dof-coc-fs';
const STOCK_HASH = 696571594;
const ANCHOR = 'float depth = GetLinearDepth(v_uv);';
const ALIGNED = `float depth;
  if (cocParams.w > 0.5) {
    ivec2 extent = textureSize(DepthTex, 0);
    vec2 rasterUV = fixUV(v_uv + mainTexTexelSize.xy);
    ivec2 px = clamp(ivec2(floor(rasterUV * vec2(extent))), ivec2(0), extent - 1);
    float clipDepth = texelFetch(DepthTex, px, 0).r * 2.0 - 1.0;
    depth = -GetCameraDepthRH(clipDepth, cc_matProj);
  } else {
    depth = GetLinearDepth(v_uv);
  }`;

export function airWebGL2DOFFragment(effect: string, program: string, hash: number, fragment: string): string {
    if (effect !== EFFECT || program !== PROGRAM || hash !== STOCK_HASH) return fragment;
    const first = fragment.indexOf(ANCHOR);
    if (first < 0 || first !== fragment.lastIndexOf(ANCHOR)) return fragment;
    return fragment.replace(ANCHOR, ALIGNED);
}
