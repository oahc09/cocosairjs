// Shared differentiable wave field, both the water and light-plane landing use this exact function.
vec3 waterField(vec2 p) {
  float a=wave.x,t=wave.y;
  vec2 d0=normalize(vec2(1.0,0.43)),d1=normalize(vec2(-0.35,1.0)),d2=normalize(vec2(0.72,-0.7));
  float p0=dot(p,d0)*2.1+t*1.7+wave.z;
  float p1=dot(p,d1)*3.35-t*1.1+wave.z*.8;
  float p2=dot(p,d2)*5.4+t*2.2+wave.z*.4;
  float h=a*(sin(p0)+.45*sin(p1)+.17*sin(p2));
  vec2 grad=a*(2.1*cos(p0)*d0+1.5075*cos(p1)*d1+.918*cos(p2)*d2);
  // Two sub-dominant, physically differentiable capillary-scale ripples.
  // The crafted variant uses the identical gradient in water and ray landing.
  vec2 d3=normalize(vec2(-.84,-.54)),d4=normalize(vec2(.17,1.));
  float p3=dot(p,d3)*10.8-t*2.9+wave.z*.7,p4=dot(p,d4)*14.2+t*3.25+wave.z*.3;
  h+=wave.w*a*(.06*sin(p3)+.045*sin(p4));
  grad+=wave.w*a*(.648*cos(p3)*d3+.639*cos(p4)*d4);
  vec2 delta=p-impact.xy;float r=max(length(delta),.0001);float age=max(t-impact.z,0.0),ring=r-.2-age*1.25;
  float e=impact.w*.055*exp(-ring*ring*38.0-age*1.7),phase=r*24.0-age*9.0;
  h+=e*sin(phase);grad+=delta/r*e*(24.0*cos(phase)-76.0*ring*sin(phase));
  return vec3(h,grad);
}
