void main(){
 vec2 uv=lightClip.xy/lightClip.w*.5+.5;uv.y=mix(uv.y,1.-uv.y,settings.y);
 vec2 tiles=abs(fract(p.xz*2.0)-.5);
 float grout=smoothstep(.462,.495,max(tiles.x,tiles.y));
 vec3 base=mix(vec3(.23,.43,.43),vec3(.07,.18,.19),grout);
 float detail=.96+.04*sin(p.x*22.)*sin(p.z*19.);
 vec3 focus=texture(causticMap,clamp(uv,vec2(.002),vec2(.998))).rgb*settings.x;
 cc_FragColor=vec4(base*detail+focus*.7,1.);
}
