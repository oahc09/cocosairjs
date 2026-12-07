// One on-demand ortho ray. The preview stays GPU-resident between presses.
struct Query { pointCount: vec4f, sphere: vec4f }
struct Hit { vertex: u32, x: f32, y: f32, z: f32 }
@group(0) @binding(0) var<uniform> query: Query;
@group(0) @binding(1) var<storage,read> positions: array<vec4f>;
@group(0) @binding(2) var<storage,read> indices: array<u32>;
@group(0) @binding(3) var<storage,read_write> hit: Hit;

fn cross2(a: vec2f,b: vec2f) -> f32 { return a.x*b.y-a.y*b.x; }
@compute @workgroup_size(1)
fn pick() {
 let p=query.pointCount.xy;
 let pinCount=u32(query.pointCount.w);
 var minDepth=1.0;
 let delta=p-query.sphere.xy;
 let r2=query.sphere.w*query.sphere.w-dot(delta,delta);
 if (query.sphere.w>0.0 && r2>=0.0) {
   minDepth=clamp(0.5-0.23*(query.sphere.z+sqrt(r2)),0.01,0.99);
 }
 hit=Hit(0xffffffffu,0.0,0.0,0.0);
 for(var i=0u;i<u32(query.pointCount.z);i+=3u){
   let ia=indices[i];let ib=indices[i+1u];let ic=indices[i+2u];
   let a=positions[ia].xyz;let b=positions[ib].xyz;let c=positions[ic].xyz;
   let ab=b.xy-a.xy;let ac=c.xy-a.xy;let d=p-a.xy;
   let det=cross2(ab,ac);
   if(abs(det)<1e-9){continue;}
   let v=cross2(d,ac)/det;let w=cross2(ab,d)/det;let u=1.0-v-w;
   if(min(u,min(v,w)) < -1e-6){continue;}
   let depth=clamp(0.5-0.23*(a.z*u+b.z*v+c.z*w),0.01,0.99);
   if(depth>=minDepth){continue;}
   minDepth=depth;
   let candidate=select(select(ic,ib,v>=w),ia,u>=v&&u>=w);
   let hp=positions[candidate].xyz;
   hit=Hit(select(candidate,0xffffffffu,candidate<pinCount),hp.x,hp.y,hp.z);
 }
}
