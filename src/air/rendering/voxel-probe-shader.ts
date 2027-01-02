/** Runtime progressive variant of the existing D12-02 AIR DDA + L2 SH witness.
 * Output rows are padded to 16 RGBA32F texels (256 bytes for native buffer-to-texture copy).
 */
export const airVoxelProbeBakeWGSL = /* wgsl */ `
struct Config {
    dimsSamples: vec4<u32>,
    sky: vec4<f32>,
    counts: vec4<u32>,
}
@group(0) @binding(0) var<uniform> cfg: Config;
@group(0) @binding(1) var<storage, read> voxels: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> probes: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> directions: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read_write> sh: array<vec4<f32>>;


fn firstHit(origin: vec3<f32>, ray: vec3<f32>) -> i32 {
    let dims = vec3<i32>(cfg.dimsSamples.xyz);
    var cell = vec3<i32>(floor(origin));
    var advance = vec3<i32>(0);
    var next = vec3<f32>(1e30);
    var delta = vec3<f32>(1e30);
    for (var axis = 0u; axis < 3u; axis++) {
        let v = ray[axis];
        if (v == 0.0) { continue; }
        if (v < 0.0 && origin[axis] == floor(origin[axis])) {
            cell[axis] -= 1;
        }
        advance[axis] = select(-1, 1, v > 0.0);
        next[axis] = (f32(cell[axis]) + select(0.0, 1.0, v > 0.0) - origin[axis]) / v;
        delta[axis] = abs(1.0 / v);
    }
    let maxSteps = dims.x + dims.y + dims.z;
    for (var iter = 0; iter <= maxSteps; iter++) {
        if (any(cell < vec3<i32>(0)) || any(cell >= dims)) { return -1; }
        let i = cell.x + dims.x * (cell.y + dims.y * cell.z);
        if (voxels[u32(i)].w > 0.5) { return i; }
        let t = min(next.x, min(next.y, next.z));
        let tolerance = 1e-6 * max(1.0, abs(t));
        // Advance tied axes together to avoid phantom corner-contact hits.
        for (var axis = 0u; axis < 3u; axis++) {
            if (advance[axis] != 0 && next[axis] <= t + tolerance) {
                cell[axis] += advance[axis];
                next[axis] += delta[axis];
            }
        }
    }
    return -2; // diagnostic failure: impossible for a correctly traversed finite grid.
}
fn basis(d: vec3<f32>) -> array<f32, 9> {
    let x = d.x; let y = d.y; let z = d.z;
    return array<f32, 9>(
        0.2820947918,
        0.4886025119 * y, 0.4886025119 * z, 0.4886025119 * x,
        1.0925484306 * x * y, 1.0925484306 * y * z,
        0.9461746958 * (z * z - 1.0 / 3.0),
        1.0925484306 * x * z, 0.5462742153 * (x * x - y * y)
    );
}

@compute @workgroup_size(32)
fn bake(@builtin(global_invocation_id) id: vec3<u32>) {
    if (id.x >= cfg.counts.z) { return; }
    let probe = cfg.counts.y + id.x;
    if (probe >= cfg.counts.x) { return; }
    let samples = cfg.dimsSamples.w;
    let weight = 12.566370614359172 / f32(samples);
    var coefficients: array<vec3<f32>, 9>;
    for (var k = 0u; k < 9u; k++) { coefficients[k] = vec3<f32>(0.0); }
    for (var rayIndex = 0u; rayIndex < samples; rayIndex++) {
        let d = normalize(directions[rayIndex].xyz);
        let hit = firstHit(probes[probe].xyz, d);
        var color = cfg.sky.xyz;
        if (hit >= 0) { color = voxels[u32(hit)].xyz; }
        let y = basis(d);
        for (var k = 0u; k < 9u; k++) {
            coefficients[k] += color * (y[k] * weight);
        }
    }
    for (var k = 0u; k < 9u; k++) {
        sh[probe * 16u + k] = vec4<f32>(coefficients[k], 0.0);
    }
}
`;
