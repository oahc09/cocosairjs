/**
 * AIR WebGPU portability patch: constant distance in filled Graphics makes
 * fwidth(v_dist) zero. GLSL/WGSL smoothstep has undefined results for equal
 * edges, and actual WebGPU fill pixels disappear. Preserve the extracted
 * source and only regularize the GLSL4 derivative used by that backend.
 */
export function regularizeGraphicsDistanceAA(source: { vert: string; frag: string }): { vert: string; frag: string } {
    const frag = source.frag.replace(
        'float aa = fwidth(v_dist);',
        'float aa = max(fwidth(v_dist), 1e-6);',
    );
    return frag === source.frag ? source : { ...source, frag };
}
export function graphicsDistanceShaderHash(source: { vert: string; frag: string }): number {
    let value = 2166136261;
    const text = source.vert + '\n' + source.frag;
    for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
    return value >>> 0;
}
