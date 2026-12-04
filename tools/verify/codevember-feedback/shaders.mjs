// Three representative controls; the fields are 2D, not general fluid/volume solvers.
// A reserved (top-right) texel carries an update marker sampled by the presenter.
export const SIMULATION = `
ivec3 at(ivec2 p) {
    p = clampCell(p);
    if (all(equal(p, ivec2(N-1)))) return ivec3(0);
    return ivec3(round(255.0 * texelFetch(previousField, p, 0).rgb));
}
void main() {
    ivec2 p = cell(v_uv);
    int mode = int(params.z);
    bool reset = params.y > 0.5;
    bool action = params.w > 0.5;
    uint h = fieldHash(p, uint(params.x));
    if (all(equal(p, ivec2(N-1)))) {
        uint prior = reset ? 0u : uint(round(texelFetch(previousField, p, 0).r * 255.0));
        uint marker = reset ? 31u + uint(params.x) % 31u : 20u + ((prior + 31u) % 215u);
        cc_FragColor = vec4(vec3(float(marker) / 255.0), 1.0);
        return;
    }
    vec2 q = (vec2(p) + 0.5) / float(N) * 2.0 - 1.0;
    if (reset) {
        ivec3 init = ivec3(0);
        if (mode == 0) {
            if (length(q * vec2(1.0, 1.14)) < 0.72) init.r = 188 + int(h % 67u);
        } else if (mode == 1) {
            if (length(q * vec2(0.9, 1.26)) < 0.72) init.b = 72 + int(h % 96u);
        } else {
            float row = floor(float(p.y) / 14.0);
            vec2 c = vec2(mod(float(p.x) + mod(row, 2.0) * 7.0, 14.0), mod(float(p.y), 14.0)) - 7.0;
            float f = max(abs(c.x), abs(c.y) * 0.85 + abs(c.x) * 0.42);
            if (f < 1.5 && h % 5u == 0u && length(q) < 0.72) init.r = 120 + int(h % 90u);
            if (f > 4.7 && f < 6.1 && length(q) < 0.84) init.b = 174;
        }
        cc_FragColor = vec4(vec3(init) / 255.0, 1.0);
        return;
    }
    ivec3 s = at(p), west = at(p + ivec2(-1,0)), east = at(p + ivec2(1,0));
    ivec3 south = at(p + ivec2(0,-1)), north = at(p + ivec2(0,1));
    ivec3 result = s;
    if (mode == 0) {
        // Remove a seeded boundary, transport released ash one cell up, and age it in-place.
        bool edge = min(min(west.r, east.r), min(south.r, north.r)) == 0;
        int consumed = s.r > 0 && edge && action ? min(s.r, 36 + int(h % 49u)) : 0;
        int ash = max(0, max(south.g - 12, s.g - 28));
        result = ivec3(s.r - consumed, max(ash, min(255, consumed * 3)), int(h % 95u));
    } else if (mode == 1 && s.b > 0) {
        // Control only: retain the solid footprint while heat diffuses and cools.
        int incoming = (west.r + east.r + south.r + north.r) / 4;
        bool vent = abs(q.x + 0.28 * q.y + 0.03) < 0.085;
        int heat = max(s.r - 11, incoming - 6);
        result.r = action && vent ? min(255, s.r + 52 + int(h % 17u)) : max(0, heat);
        result.g = max(s.g, result.r);
    } else if (mode == 2 && length(q) < 0.84) {
        // Seeded occupancy and wall mask; stored growth front stays in the texture.
        int arrive = max(max(west.r, east.r), max(south.r, north.r));
        int transfer = s.b != 0 ? 48 : 29;
        result.r = s.r + (action && arrive > 40 ? min(255 - s.r, transfer + int(h % 5u)) : 0);
    }
    cc_FragColor = vec4(vec3(result) / 255.0, 1.0);
}
`;
export const DISPLAY = `
void main() {
    vec3 s = texelFetch(updatedField, cell(v_uv), 0).rgb;
    vec2 q = 2.0 * v_uv - 1.0;
    vec3 bg = vec3(0.028, 0.05, 0.08) + 0.033 * (1.0 - length(q) / 1.415);
    vec3 color = bg;
    if (params.x < 0.5) {
        color = mix(bg, mix(vec3(0.16, 0.29, 0.43), vec3(0.64, 0.77, 0.9), s.r), step(0.008, s.r));
        color = mix(color, vec3(1.0, 0.54, 0.18), 0.78 * s.g);
    } else if (params.x < 1.5) {
        if (s.b > 0.0) color = mix(vec3(0.14, 0.11, 0.19) + vec3(0.09) * s.b,
            mix(vec3(0.78, 0.1, 0.08), vec3(1.0, 0.82, 0.19), s.r), s.r);
    } else {
        color = mix(bg, mix(vec3(0.26, 0.13, 0.075), vec3(0.79, 0.59, 0.27), s.b), max(s.r * 0.9, s.b * 0.7));
    }
    if (v_uv.x > 0.92 && v_uv.y > 0.92) color = vec3(texelFetch(updatedField, ivec2(N - 1), 0).r);
    cc_FragColor = vec4(color, 1.0);
}
`;
