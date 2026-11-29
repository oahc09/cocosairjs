/*
 Copyright (c) 2026-2027 oahc09@gmail.com

 Permission is hereby granted, free of charge, to any person obtaining a copy
 of this software and associated documentation files (the "Software"), to deal
 in the Software without restriction, including without limitation the rights
 to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
 of the Software, and to permit persons to whom the Software is furnished to
 do so, subject to the following conditions:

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
const fields = `
struct Particle { pv: vec4f, home: vec4f }
struct Step { pointer: vec4f, motion: vec4f }
`;

export const particleCompute =
    fields +
    `
const SIDE: u32 = 64u;
const SLOTS: u32 = 32u;
const NONE: u32 = 0xffffffffu;
@group(0) @binding(0) var<storage, read_write> particles: array<Particle>;
@group(0) @binding(1) var<uniform> step: Step;
@group(0) @binding(2) var<storage, read_write> counts: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> slots: array<u32>;
@group(0) @binding(4) var<storage, read_write> links: array<u32>;

@compute @workgroup_size(64)
fn integrate(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= arrayLength(&particles)) { return; }
    var state = particles[id.x].pv;
    let home = particles[id.x].home.xy;
    let dt = step.motion.x;
    let d = state.xy - step.pointer.xy;
    let n = d / max(length(d), 0.001);
    let r = step.pointer.w;
    let falloff = 1.0 - smoothstep(0.0, r, length(d));
    let stir = (vec2f(-n.y, n.x) - n * 0.62) * step.pointer.z * falloff;
    let accel = (home - state.xy) * step.motion.y + stir;
    var vel = (state.zw + accel * dt) * exp(-step.motion.z * dt);
    vel *= min(1.0, 2.0 / max(length(vel), 0.001));
    let next = state.xy + vel * dt;
    vel = select(vel, -0.5 * vel, abs(next) > vec2f(0.999));
    particles[id.x].pv = vec4f(clamp(next, vec2f(-0.999), vec2f(0.999)), vel);
}
fn cell(p: vec2f) -> vec2i { return clamp(vec2i(floor((p + vec2f(1.0)) * 32.0)), vec2i(0), vec2i(63)); }
fn index(c: vec2i) -> u32 { return u32(c.y) * SIDE + u32(c.x); }
@compute @workgroup_size(64)
fn insert(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= arrayLength(&particles)) { return; }
    let c = index(cell(particles[id.x].pv.xy));
    let i = atomicAdd(&counts[c], 1u);
    if (i < SLOTS) { slots[c * SLOTS + i] = id.x; }
}
@compute @workgroup_size(64)
fn link(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= arrayLength(&particles)) { return; }
    if (step.motion.w <= 0.0) { links[id.x] = NONE; return; }
    let p = particles[id.x].pv.xy;
    let base = cell(p);
    var best: u32 = NONE;
    var bestDistance = step.motion.w * step.motion.w;
    for (var y = -1; y <= 1; y++) {
        for (var x = -1; x <= 1; x++) {
            let c = base + vec2i(x, y);
            if (any(c < vec2i(0)) || any(c >= vec2i(64))) { continue; }
            let bucket = index(c);
            let n = min(atomicLoad(&counts[bucket]), SLOTS);
            for (var j = 0u; j < n; j++) {
                let other = slots[bucket * SLOTS + j];
                if (other == id.x) { continue; }
                let diff = p - particles[other].pv.xy;
                let distance = dot(diff, diff);
                if (distance < bestDistance || (distance == bestDistance && other < best)) {
                    bestDistance = distance;
                    best = other;
                }
            }
        }
    }
    links[id.x] = best;
}
`;

export const particleRender =
    fields +
    `
struct View { viewport: vec2f, size: f32, gain: f32 }
struct Output { @builtin(position) clip: vec4f, @location(0) uv: vec2f, @location(1) glow: f32 }
@group(0) @binding(0) var<storage, read> particles: array<Particle>;
@group(0) @binding(1) var<storage, read> links: array<u32>;
@group(0) @binding(2) var<uniform> view: View;
const quad: array<vec2f, 6> = array<vec2f, 6>(
  vec2f(-1.,-1.),vec2f(1.,-1.),vec2f(1.,1.),vec2f(-1.,-1.),vec2f(1.,1.),vec2f(-1.,1.)
);
fn scale() -> vec2f { return vec2f(min(view.viewport.x, view.viewport.y)) / view.viewport; }
@vertex fn point(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Output {
    let q = quad[v];
    let p = particles[i].pv;
    let speed = length(p.zw);
    let dir = select(vec2f(1.,0.), p.zw / max(speed, 0.0001), speed > 0.0001);
    let offset = dir * q.x * (view.size + min(speed * 5.0, 5.0)) +
        vec2f(-dir.y, dir.x) * q.y * view.size;
    return Output(vec4f(p.xy * scale() + 2.0 * offset / view.viewport, 0., 1.), q, view.gain);
}
@vertex fn edge(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Output {
    let j = links[i];
    if (j == 0xffffffffu) { return Output(vec4f(2.,2.,0.,1.),vec2f(2.),0.); }
    if (j < i && links[j] == i) { return Output(vec4f(2.,2.,0.,1.),vec2f(2.),0.); }
    let q = quad[v];
    let a = particles[i].pv.xy;
    let b = particles[j].pv.xy;
    let d = b - a;
    let normal = vec2f(-d.y, d.x) / max(length(d), 0.0001);
    let p = mix(a, b, q.x * 0.5 + 0.5) * scale();
    return Output(vec4f(p + normal * q.y * 1.25 / view.viewport,0.,1.),q,0.20 * view.gain);
}
@fragment fn dotColor(input: Output) -> @location(0) vec4f {
    let a = exp(-3.5 * dot(input.uv,input.uv)) * (1.0 - smoothstep(0.70,1.0,length(input.uv)));
    return vec4f(vec3f(0.12,0.50,1.0) * a * input.glow, a * input.glow);
}
@fragment fn lineColor(input: Output) -> @location(0) vec4f {
    let a = (1.0 - abs(input.uv.y)) * input.glow;
    return vec4f(vec3f(0.10,0.42,0.86) * a, a);
}
`;
