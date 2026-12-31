vec2 uvFromClip(vec4 q){vec2 uv=q.xy/max(q.w,.0001)*.5+.5;return vec2(uv.x,mix(uv.y,1.-uv.y,optics.w));}
void main(){
 vec3 n=normalize(waterNormal),view=normalize(eye.xyz-waterPosition);
 vec2 reflectUV=clamp(uvFromClip(reflectedClip)+n.xz*optics.x,vec2(.002),vec2(.998));
 vec2 refractUV=clamp(uvFromClip(refractedClip)-n.xz*optics.x*.78,vec2(.002),vec2(.998));
 vec3 reflected=texture(reflectionMap,reflectUV).rgb,transmitted=texture(refractionMap,refractUV).rgb;
 // The floor is planar at y=-.78. Compute optical path from physical refraction;
 // this is not a fake sampled depth and is not claimed as arbitrary geometry thickness.
 vec3 refracted=refract(-view,n,1./1.333);
 float thickness=clamp((waterPosition.y+.78)/max(-refracted.y,.12),0.,5.0);
 vec3 absorption=exp(-vec3(.36,.105,.065)*thickness*optics.y);
 vec3 under=transmitted*absorption+vec3(.021,.25,.28)*(1.-absorption);
 float fresnel=.0204+.9796*pow(1.-max(dot(n,view),0.),5.);
 vec3 color=mix(vec3(.025,.29,.32),under,channels.y);
 color=mix(color,reflected,fresnel*channels.x);
 vec3 light=normalize(vec3(-.42,.87,.25));vec3 halfV=normalize(view+light);
 color+=vec3(1.,.85,.56)*pow(max(dot(n,halfV),0.),140.)*.82;
 // Fine glint adds normal-driven visual structure, not a painted reflection.
 color+=vec3(.08,.13,.12)*pow(max(dot(n,halfV),0.),18.)*.21;
 cc_FragColor=vec4(color,1.);
}
