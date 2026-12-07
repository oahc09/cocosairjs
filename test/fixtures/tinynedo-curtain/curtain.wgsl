struct View { scaleCenter: vec4f, sphere: vec4f, mesh: vec4f }
@group(0) @binding(0) var<uniform> globals: View;
struct Out {
 @builtin(position) clip: vec4f, @location(0) n: vec3f,
 @location(1) local: vec2f, @location(2) world: vec3f
}
fn project(p: vec3f) -> vec4f {
 return vec4f(2.0 * p.x / globals.scaleCenter.x,
   2.0 * (p.y - globals.scaleCenter.z) / globals.scaleCenter.y,
   clamp(0.5 - p.z * 0.23, 0.01, 0.99), 1.0);
}
@vertex fn clothVertex(@location(0) p: vec4f, @location(1) n: vec4f, @builtin(vertex_index) i: u32) -> Out {
 let g = u32(globals.mesh.x);
 return Out(project(p.xyz), n.xyz, vec2f(f32(i % g), f32(i / g))/f32(g-1u), p.xyz);
}
@fragment fn clothFragment(in: Out, @builtin(front_facing) front: bool) -> @location(0) vec4f {
 let n = normalize(in.n) * select(-1.0, 1.0, front);
 let l = normalize(vec3f(-0.42, 0.72, 0.57));
 let diffuse = 0.35+0.65*abs(dot(n,l));
 let rim = pow(1.0-abs(n.z), 2.0);
 let fold = 0.91+0.09*cos(in.local.x*26.0);
 let seam = 1.0-smoothstep(0.017,0.022,min(in.local.x,1.0-in.local.x));
 let band = smoothstep(0.88,0.89,in.local.y)*(1.0-smoothstep(0.95,0.96,in.local.y));
 let base = mix(vec3f(0.13,0.57,0.63),vec3f(0.69,0.69,0.38),max(seam,band*0.85));
 return vec4f(base*diffuse*fold + vec3f(0.19,0.23,0.28)*rim,1.0);
}
@vertex fn sphereVertex(@builtin(vertex_index) i: u32) -> Out {
 let cell=i/6u; let corner=i%6u;
 let dx=array<u32,6>(0,0,1,1,0,1);
 let dy=array<u32,6>(0,1,0,0,1,1);
 let u=f32(cell%40u+dx[corner])/40.0;
 let v=f32(cell/40u+dy[corner])/24.0;
 let a=u*6.283185307; let b=v*3.141592654;
 let n=vec3f(sin(b)*cos(a),cos(b),sin(b)*sin(a));
 let p=globals.sphere.xyz+globals.sphere.w*n;
 return Out(project(p),n,vec2f(u,v),p);
}
@fragment fn sphereFragment(in: Out) -> @location(0) vec4f {
 let n=normalize(in.n);let l=normalize(vec3f(-0.42,0.72,0.57));
 let d=max(0.0,dot(n,l));let s=pow(max(0.0,dot(n,normalize(l+vec3f(0.0,0.0,1.0)))),24.0);
 return vec4f(vec3f(0.33,0.18,0.06)+vec3f(0.59,0.37,0.18)*d+vec3f(0.44,0.36,0.28)*s,1.0);
}
