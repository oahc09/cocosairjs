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

// Based on the E09 Glass lens math (Shader Effects Inc., MIT, see licenses/LICENSE_shader_effects_glass.txt).
export const AIR_GLASS_BODY = `const float PI_OVER_180 = 0.017453292519943295;
float sdf(vec2 p) {
    vec2 q = abs(p) - glass0.xy * 0.5 + glass1.w;
    float body = length(max(q, vec2(0.0))) + min(max(q.x, q.y), 0.0) - glass1.w;
#if USE_DROPLET
    float circle = length(p - glassDrop.xy) - glassDrop.z;
    float softness = glassDrop.w;
    float join = max(softness - abs(body - circle), 0.0) / max(softness, 0.001);
    return min(body, circle) - join * join * softness * 0.25;
#else
    return body;
#endif
}
vec4 unpremultiply(vec4 c) {
    return vec4(c.a > 0.001 ? c.rgb / c.a : vec3(0.0), c.a);
}
vec4 sampleLens(vec2 uv) {
#if USE_BLUR
    vec4 sum = vec4(0.0);
    for (int i = 0; i < 9; i++) {
        float angle = float(i) * 2.39996322972865332;
        float r = sqrt(float(i) / 9.0);
        vec2 disk = vec2(cos(angle), sin(angle)) * r;
        sum += texture(childTexture, uv + disk / glass5.zw * glass1.x * 2.0);
    }
    return sum / 9.0;
#else
    return texture(childTexture, uv);
#endif
}
vec3 encode(vec3 c) {
    return mix(1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055,
               12.92 * c, lessThanEqual(c, vec3(0.0031308)));
}
void main() {
    vec2 screenUV = gl_FragCoord.xy / glass5.xy;
    vec2 f = screenUV * glass5.zw - glassRect.xy - glass0.xy * 0.5;
    float sRaw = sdf(f);
    vec2 grad = vec2(sdf(f + vec2(0.5, 0.0)), sdf(f + vec2(0.0, 0.5))) - vec2(sRaw);
    grad *= 2.0;
    float s = sRaw;
    float depthNorm = clamp(-s / max(glass0.w, 0.5), 0.0, 1.0);
    float refrStrength = (1.0 - depthNorm) * (1.0 - depthNorm);
    float slopeScale = min(1.0, 12.0 / max(length(grad), 0.0001));
    vec2 offset = -grad * slopeScale * glass0.z * refrStrength / glass5.zw;
    vec2 lensUV = screenUV + (f / glass5.zw) * (1.0 / glass1.z - 1.0) + offset;
    vec4 lens;
#if USE_ABERRATION
    vec2 chr = offset * glass1.y * 0.06;
    vec4 rc = sampleLens(lensUV + chr);
    vec4 gc = sampleLens(lensUV);
    vec4 bc = sampleLens(lensUV - chr);
    lens = vec4(rc.r, gc.g, bc.b, gc.a);
#else
    lens = sampleLens(lensUV);
#endif
    lens = unpremultiply(lens);
    vec4 base = unpremultiply(texture(childTexture, screenUV));
    vec3 tinted = mix(lens.rgb, glass4.rgb, glass3.y);
    if (glass3.z > 0.5) tinted *= dot(lens.rgb, vec3(0.299, 0.587, 0.114)) /
                                  max(dot(tinted, vec3(0.299, 0.587, 0.114)), 0.0001);
    float pxH = max(fwidth(s), 0.45);
    float sharp = 36.0;
    float w1 = max(sharp * 0.03125, pxH * 1.5);
    float rb1 = clamp(-s / w1, 0.0, 1.0);
    float w2 = max(sharp * 0.0625, pxH * 1.5);
    float rb2base = clamp(-(s - pxH) / w2, 0.0, 1.0) - clamp(-s / w2, 0.0, 1.0);
    vec2 light = vec2(cos(glass2.x * PI_OVER_180), sin(glass2.x * PI_OVER_180));
    float rb2 = rb2base * clamp(dot(grad, light) * 0.5 + 0.5, 0.0, 1.0) * glass2.y;
    vec3 normal = normalize(vec3(grad, 2.0));
    vec3 halfVector = vec3(light, 2.0) * 0.4472135954999579;
    float specular = pow(clamp(dot(normal, halfVector), 0.0, 1.0), exp2(8.0 - glass2.z * 7.0)) * glass2.y * refrStrength;
    float fresnelDepth = clamp(-s / max(glass3.x, 0.5), 0.0, 1.0);
    float rim = (1.0 - fresnelDepth) * (1.0 - fresnelDepth) * glass2.w * rb1;
    vec4 lighting = vec4(tinted + vec3(rb2 + specular + rim), lens.a + rb2);
    float transition = smoothstep(0.0, 1.0, rb1);
    vec4 result = mix(base, lighting, transition);
    result.a *= transition * glassRect.z;
    cc_FragColor = glass4.a > 0.5 ? result : vec4(encode(result.rgb), result.a);
}`;
