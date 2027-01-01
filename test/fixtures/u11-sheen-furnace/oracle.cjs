// Independent directional-hemispherical integral for the existing Charlie
// distribution and Neubelt visibility. Cosine-sampled incident directions;
// PDF NdotL/pi cancels the rendering cosine, no engine LUT coefficients.
function energy(roughness,nv,samples=262144){
 const r=Math.max(roughness*roughness,.0001),inv=1/r,vx=Math.sqrt(1-nv*nv);
 let sum=0;
 for(let i=0;i<samples;i++){
  let bits=i,rad=0,w=.5;while(bits){rad+=(bits&1)*w;bits>>>=1;w*=.5;}
  const z=Math.sqrt((i+.5)/samples),phi=2*Math.PI*rad,lxy=Math.sqrt(1-z*z);
  const hx=vx+lxy*Math.cos(phi),hy=lxy*Math.sin(phi),hz=nv+z;
  const nh2=hz*hz/(hx*hx+hy*hy+hz*hz);
  const d=(2+inv)*Math.pow(Math.max(1-nh2,0),inv*.5)/(2*Math.PI);
  const vis=1/Math.max(4*(z+nv-z*nv),.0001);
  sum+=Math.PI*d*vis;
 }
 return sum/samples;
}
module.exports={energy};
