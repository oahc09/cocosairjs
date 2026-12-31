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
// Independently authored WGSL. Upstream three #36137 uses view-aligned raster slice atlases;
// this AIR pilot instead accumulates fixed-axis LOCAL slices with bounded integer atomics,
// allowing independent fields and reuse between camera views without a global grid.
const state = `
struct Particle { positionAge: vec4f, velocityLife: vec4f }
struct Sim { dimensions: vec4u, seedStep: vec4u, motion: vec4f, mass: vec4f }
@group(0) @binding(0) var<storage, read_write> particles: array<Particle>;
@group(0) @binding(1) var<uniform> sim: Sim;
@group(0) @binding(2) var<storage, read_write> sums: array<atomic<u32>>;
@group(0) @binding(3) var atlas: texture_storage_2d<rgba16float,write>;
fn hash(v:u32)->u32 {
    var x=v;
    x=(x^(x>>16u))*0x7feb352du; x=(x^(x>>15u))*0x846ca68bu; return x^(x>>16u);
}
fn rnd(v:u32)->f32 { return f32(hash(v)&0x00ffffffu)/16777216.0; }
fn born(i:u32,sequence:u32,stagger:bool)->Particle {
    let seed=sim.seedStep.x ^ (i*747796405u) ^ (sequence*2891336453u);
    let shape=sim.seedStep.z;
    let age=select(0.0,rnd(seed+31u),stagger);
    let angle=rnd(seed+11u)*6.2831853;
    let radial=sqrt(rnd(seed+13u))*(0.075+age*0.22);
    var p=vec3f(0.5+cos(angle)*radial,0.07+age*0.76,0.5+sin(angle)*radial);
    var v=vec3f(cos(angle)*0.035,0.18+0.12*rnd(seed+17u),sin(angle)*0.035);
    if(shape==1u){p.y=0.07+age*0.62;v.y=0.25+0.14*rnd(seed+17u);}
    if(shape==2u){p=vec3f(0.1+0.8*rnd(seed),0.1+0.8*rnd(seed+7u),0.1+0.8*rnd(seed+9u));v=(vec3f(rnd(seed+3u),rnd(seed+2u),rnd(seed+6u))-0.5)*0.07;}
    return Particle(vec4f(p,age),vec4f(v,1.8+2.2*rnd(seed+3u)));
}
@compute @workgroup_size(64)
fn reset(@builtin(global_invocation_id) id:vec3u) {
    if(id.x>=sim.dimensions.x){return;}
    particles[id.x]=born(id.x,0u,true);
}
@compute @workgroup_size(64)
fn integrate(@builtin(global_invocation_id) id:vec3u){
    if(id.x>=sim.dimensions.x){return;}
    var pt=particles[id.x];let dt=sim.motion.x;
    let age=pt.positionAge.w+dt/max(pt.velocityLife.w,0.001);
    let p=pt.positionAge.xyz;let wave=f32(sim.seedStep.y)*0.022;
    let swirl=vec3f(sin(12.0*p.y+wave)-cos(8.0*p.z-wave),0.2*sin(17.0*p.x+wave),cos(12.0*p.y-wave)-sin(9.0*p.x+wave));
    let accel=vec3f(0.0,sim.motion.y,0.0)+swirl*sim.motion.z;
    var vel=(pt.velocityLife.xyz+accel*dt)*exp(-sim.motion.w*dt);
    vel*=min(1.0,2.0/max(length(vel),1e-6));
    let next=p+vel*dt;
    if(age>=1.0 || any(next<vec3f(0.0)) || any(next>vec3f(1.0))){
        particles[id.x]=born(id.x,sim.seedStep.y,false);
    } else { particles[id.x]=Particle(vec4f(next,age),vec4f(vel,pt.velocityLife.w)); }
}
fn cellIndex(p:vec3u)->u32 {
    let n=sim.dimensions.y; return (p.z*n*n+p.y*n+p.x)*2u;
}
@compute @workgroup_size(64)
fn deposit(@builtin(global_invocation_id) id:vec3u){
    if(id.x>=sim.dimensions.x){return;}
    let pt=particles[id.x];let age=pt.positionAge.w;
    if(age<0.0 || age>=1.0 || any(pt.positionAge.xyz<vec3f(0.0)) || any(pt.positionAge.xyz>vec3f(1.0))){return;}
    var density=smoothstep(0.0,0.10,age)*(1.0-smoothstep(0.50,1.0,age));
    var emission=0.0;
    if(sim.seedStep.z==1u){density*=0.65; emission=(1.0-smoothstep(0.25,0.9,age))*smoothstep(0.0,0.04,age);}
    if(sim.seedStep.z==2u){density=1.0;}
    let dims=vec3u(sim.dimensions.y,sim.dimensions.y,sim.dimensions.z);
    let g=clamp(pt.positionAge.xyz*vec3f(dims)-vec3f(0.5),vec3f(0.0),vec3f(dims-vec3u(1u)));
    let lo=vec3u(floor(g));let t=fract(g);let hi=min(lo+vec3u(1u),dims-vec3u(1u));
    for(var z=0u;z<2u;z++){for(var y=0u;y<2u;y++){for(var x=0u;x<2u;x++){
        let corner=vec3u(x,y,z);let q=select(lo,hi,corner==vec3u(1u));
        let w=select(vec3f(1.0)-t,t,corner==vec3u(1u));let weight=w.x*w.y*w.z;
        let index=cellIndex(q);
        atomicAdd(&sums[index],u32(round(density*weight*65536.0)));
        atomicAdd(&sums[index+1u],u32(round(emission*weight*65536.0)));
    }}}
}
@compute @workgroup_size(8,8)
fn resolveAtlas(@builtin(global_invocation_id) id:vec3u){
    let ext=textureDimensions(atlas);if(any(id.xy>=ext)){return;}
    let n=sim.dimensions.y;let slice=(id.y/n)*sim.dimensions.w+id.x/n;
    if(slice>=sim.dimensions.z){textureStore(atlas,vec2i(id.xy),vec4f(0.0));return;}
    let index=cellIndex(vec3u(id.x%n,id.y%n,slice));
    let factor=f32(n*n*sim.dimensions.z)/(65536.0*f32(sim.dimensions.x));
    let density=f32(atomicLoad(&sums[index]))*factor*sim.mass.x+sim.mass.z;
    let emission=f32(atomicLoad(&sums[index+1u]))*factor*sim.mass.y+sim.mass.w;
    textureStore(atlas,vec2i(id.xy),vec4f(min(density,65504.0),min(emission,65504.0),0.0,0.0));
}
`;
export const airVolumeCompute = state;

const quad = `
@vertex fn fullScreen(@builtin(vertex_index) v:u32)->@builtin(position) vec4f {
    let p=array<vec2f,3>(vec2f(-1.0,-1.0),vec2f(3.0,-1.0),vec2f(-1.0,3.0));
    return vec4f(p[v],0.0,1.0);
}
`;
const rayUniform = `
struct Ray {
    inverseVP:mat4x4f, minBounds:vec4f, maxBounds:vec4f, viewportSteps:vec4f,
    lightDir:vec4f, lightColor:vec4f, scatter:vec4f, emission:vec4f, atlasDims:vec4u
}
fn depthRasterUV(uv:vec2f,ray:Ray)->vec2f{return uv+vec2f(ray.minBounds.w,ray.maxBounds.w);}
`;
export const airVolumeRay =
    quad + rayUniform +
    `
@group(0) @binding(0) var<uniform> ray:Ray;
@group(0) @binding(1) var volumeAtlas:texture_2d<f32>;
@group(0) @binding(2) var atlasSampler:sampler;
@group(0) @binding(3) var opaqueDepth:texture_depth_2d;
struct FragmentOut { @location(0) color:vec4f, @location(1) depth:f32 }
fn point(uv:vec2f,depth:f32)->vec4f{
    return ray.inverseVP*vec4f(uv.x*2.0-1.0,1.0-uv.y*2.0,depth,1.0);
}
fn slab(origin:vec3f,d:vec3f)->vec2f{
    let parallel=abs(d)<vec3f(1e-7);
    if((parallel.x&&(origin.x<ray.minBounds.x||origin.x>ray.maxBounds.x))||
       (parallel.y&&(origin.y<ray.minBounds.y||origin.y>ray.maxBounds.y))||
       (parallel.z&&(origin.z<ray.minBounds.z||origin.z>ray.maxBounds.z))){return vec2f(1.0,0.0);}
    let dd=select(d,vec3f(1.0),parallel);
    let a=(ray.minBounds.xyz-origin)/dd;let b=(ray.maxBounds.xyz-origin)/dd;
    let lo=select(min(a,b),vec3f(-1e20),parallel);
    let hi=select(max(a,b),vec3f(1e20),parallel);
    return vec2f(max(lo.x,max(lo.y,lo.z)),min(hi.x,min(hi.y,hi.z)));
}
fn sampleSlice(p:vec2f,z:u32)->vec2f{
    let n=f32(ray.atlasDims.x);
    let tile=vec2f(f32(z%ray.atlasDims.z),f32(z/ray.atlasDims.z))*n;
    let local=clamp(p*n-vec2f(0.5),vec2f(0.0),vec2f(n-1.0));
    let uv=(tile+local+vec2f(0.5))/vec2f(textureDimensions(volumeAtlas));
    return textureSampleLevel(volumeAtlas,atlasSampler,uv,0.0).rg;
}
fn sampleVolume(world:vec3f)->vec2f{
    let p=(world-ray.minBounds.xyz)/(ray.maxBounds.xyz-ray.minBounds.xyz);
    if(any(p<vec3f(0.0))||any(p>vec3f(1.0))){return vec2f(0.0);}
    let z=clamp(p.z*f32(ray.atlasDims.y)-0.5,0.0,f32(ray.atlasDims.y-1u));
    let a=u32(floor(z));let b=min(a+1u,ray.atlasDims.y-1u);
    return mix(sampleSlice(p.xy,a),sampleSlice(p.xy,b),fract(z));
}
fn phase(cosTheta:f32,g:f32)->f32 {
    // HG normalized relative to isotropic (phase=1 at g=0).
    return (1.0-g*g)/pow(max(1.0+g*g-2.0*g*cosTheta,0.001),1.5);
}
fn shadow(p:vec3f)->f32{
    let count=u32(ray.viewportSteps.w);
    if(count==0u){return 1.0;}
    let l=ray.lightDir.xyz;let cut=slab(p,l);
    let dist=max(cut.y,0.0);let ds=dist/f32(count);var tau=0.0;
    for(var s=0u;s<count;s++){tau+=sampleVolume(p+l*((f32(s)+0.5)*ds)).x*ds;}
    return exp(-tau);
}
@fragment fn march(@builtin(position) pixel:vec4f)->FragmentOut {
    let uv=depthRasterUV(pixel.xy/ray.viewportSteps.xy,ray);let depthSize=textureDimensions(opaqueDepth);
    let ij=min(vec2u(clamp(uv,vec2f(0.0),vec2f(1.0))*vec2f(depthSize)),depthSize-vec2u(1u));
    let depth=textureLoad(opaqueDepth,vec2i(ij),0);
    let near=point(uv,0.0);let far=point(uv,1.0);let scene=point(uv,depth);
    if(abs(near.w)<1e-7||abs(far.w)<1e-7||abs(scene.w)<1e-7){return FragmentOut(vec4f(0.0),depth);}
    let origin=near.xyz/near.w;let end=far.xyz/far.w;
    let delta=end-origin;let len=length(delta);
    if(len<1e-7){return FragmentOut(vec4f(0.0),depth);}
    let dir=delta/len;let span=slab(origin,dir);
    let a=max(0.0,span.x);let b=min(span.y,min(len,max(0.0,dot(scene.xyz/scene.w-origin,dir))));
    if(!(b>a)){return FragmentOut(vec4f(0.0),depth);}
    let count=u32(ray.viewportSteps.z);let ds=(b-a)/f32(count);
    let lightPhase=phase(dot(ray.lightDir.xyz,-dir),ray.lightDir.w);
    var T=1.0;var radiance=vec3f(0.0);
    for(var s=0u;s<count;s++){
        let p=origin+dir*(a+(f32(s)+0.5)*ds);let medium=sampleVolume(p);
        let sigma=max(medium.x,0.0);let emissive=max(medium.y,0.0);
        if(sigma<=0.0 && emissive<=0.0){continue;}
        let segmentT=exp(-sigma*ds);let alpha=1.0-segmentT;
        let integral=select(ds,alpha/max(sigma,1e-7),sigma>1e-7);
        let lit=ray.scatter.rgb*(vec3f(ray.lightColor.w)+ray.lightColor.rgb*lightPhase*shadow(p));
        radiance+=T*(lit*alpha+ray.emission.rgb*emissive*integral);
        T*=segmentT;
        // No cutoff in the analytic path: full Beer-Lambert product is retained.
    }
    return FragmentOut(vec4f(min(radiance,vec3f(65504.0)),clamp(1.0-T,0.0,1.0)),depth);
}
`;
export const airVolumeComposite =
    quad + rayUniform +
    `
@group(0) @binding(0) var sceneColor:texture_2d<f32>;
@group(0) @binding(1) var lowVolume:texture_2d<f32>;
@group(0) @binding(2) var lowDepth:texture_2d<f32>;
@group(0) @binding(3) var sceneDepth:texture_depth_2d;
@group(0) @binding(4) var<uniform> ray:Ray;
@fragment fn combine(@builtin(position) pixel:vec4f)->@location(0) vec4f {
    let size=textureDimensions(sceneColor);let i=vec2i(pixel.xy);
    let src=textureLoad(sceneColor,i,0);let uv=pixel.xy/vec2f(size);
    let depthSize=textureDimensions(sceneDepth);
    let depthUV=clamp(depthRasterUV(uv,ray),vec2f(0.0),vec2f(1.0));
    let depthPixel=min(vec2u(depthUV*vec2f(depthSize)),depthSize-vec2u(1u));
    let fullDepth=textureLoad(sceneDepth,vec2i(depthPixel),0);
    let small=vec2i(textureDimensions(lowVolume));
    let low=uv*vec2f(small)-vec2f(0.5);
    let base=vec2i(floor(low));let f=fract(low);
    var volume=vec4f(0.0);var weight=0.0;
    for(var y=0;y<2;y++){for(var x=0;x<2;x++){
        let q=clamp(base+vec2i(x,y),vec2i(0),small-vec2i(1));
        let d=textureLoad(lowDepth,q,0).x;
        // Reject samples integrated farther through a closer opaque edge. Equal depth
        // recovers bilinear colour, nearer candidates only conservatively under-fill.
        if(d>fullDepth+0.0005){continue;}
        let w=select(1.0-f.x,f.x,x==1)*select(1.0-f.y,f.y,y==1);
        volume+=textureLoad(lowVolume,q,0)*w;weight+=w;
    }}
    if(weight>1e-7){volume/=weight;}
    return volume+src*(1.0-volume.a);
}
`;
