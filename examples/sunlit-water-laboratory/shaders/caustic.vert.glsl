/* WAVE */
vec2 landing(vec2 p){
 vec3 f=waterField(p),n=normalize(vec3(-f.y,1.,-f.z));
 vec3 ray=refract(normalize(vec3(.42,-.87,-.25)),n,1./1.333);
 return p+ray.xz*((1.14+f.x)/max(-ray.y,.1));
}
void main(){
 vec2 p=(cc_matWorld*vec4(a_position,1.)).xz;float e=.012;
 vec2 xy=landing(p),dx=(landing(p+vec2(e,0))-landing(p-vec2(e,0)))/(2.*e);
 vec2 dz=(landing(p+vec2(0,e))-landing(p-vec2(0,e)))/(2.*e);
 focus=clamp(1./max(abs(dx.x*dz.y-dx.y*dz.x),.09),0.,6.);
 gl_Position=cc_matViewProj*vec4(xy.x,-.78,xy.y,1.);
}
