/** Independent bounded local-height UV ray. Source direction:
 * three.js #36134, 6f694ad364203de760f9bfe917970625eb2267ac.
 * No topology/depth modification; fixed texture LOD is chosen before divergent loop.
 */
export function airParallaxShader(language: 'glsl1'|'glsl3'|'glsl4'): string {
    const sample = language === 'glsl1' ? 'texture2D(parallaxHeightMap,q).r' : 'textureLod(parallaxHeightMap,q,lod).r';
    return [
        '#if USE_AIR_PARALLAX',
        'vec3 airPomTrace=vec3(0.0); vec2 airPomDelta=vec2(0.0);',
        'vec2 airPomUV(vec2 uv,float bit) {',
        'float selected=mod(floor(airParallaxMask.x/bit),2.0);',
        'return selected>0.5?clamp(uv+airPomDelta,0.0,1.0):uv;',
        '}',
        '#define AIR_POM_SLOT_UV(uv,bit) airPomUV(uv,bit)',
        'vec2 airPomHeightUV(vec2 uv){return vec2(dot(airParallaxUV0.xyz,vec3(uv,1.0)),dot(airParallaxUV1.xyz,vec3(uv,1.0)));}',
        'float airPomRecess(vec2 uv,float lod){vec2 q=clamp(airPomHeightUV(clamp(uv,0.0,1.0)),0.0,1.0); return 1.0-clamp(' + sample + ',0.0,1.0);}',
        'vec3 airMarchParallax(vec2 rawUV) {',
        'vec2 uv=clamp(rawUV,0.0,1.0);',
        // Derivative frame from selected base UV, independent of transformed height or normal maps.
        'vec3 px=dFdx(v_position),py=dFdy(v_position); vec2 ux=dFdx(rawUV),uy=dFdy(rawUV);',
        'vec2 hu=airPomHeightUV(rawUV); vec2 hx=dFdx(hu),hy=dFdy(hu); float lod=0.0;',
        ...(language==='glsl1'?[]:['vec2 ts=vec2(textureSize(parallaxHeightMap,0)); lod=max(0.0,log2(max(max(length(hx*ts),length(hy*ts)),1e-6)));']),
        'float det=ux.x*uy.y-ux.y*uy.x;',
        'if(abs(det)<1e-12 || airParallaxParams.x<=0.0) return vec3(rawUV,0.0);',
        'vec3 n=normalize(v_normal); vec3 pU=(px*uy.y-py*ux.y)/det; vec3 pV=(py*ux.x-px*uy.x)/det;',
        'vec3 t=pU-n*dot(n,pU); if(dot(t,t)<1e-12) return vec3(rawUV,0.0);',
        't=normalize(t); vec3 b=normalize(cross(n,t))*((dot(cross(n,t),pV)<0.0)?-1.0:1.0);',
        // Orthographic direction is camera +Z, not a varying per-pixel camera-position vector.
        'vec3 v=abs(cc_matProj[3][3])>0.5?normalize(cc_matViewInv[2].xyz):normalize(cc_cameraPos.xyz-v_position);',
        'float vz=dot(n,v); if(vz<=0.0) return vec3(rawUV,0.0);',
        'vec2 shift=vec2(dot(t,v),dot(b,v))*airParallaxParams.x/max(vz,0.05);',
        'int count=int(mix(airParallaxParams.z,airParallaxParams.y,clamp(vz,0.0,1.0)));',
        'if(airPomRecess(uv,lod)<=0.0) return vec3(uv,0.0);',
        'float lo=0.0,hi=1.0; float stepSize=1.0/float(count);',
        'for(int i=1;i<=64;i++){if(i>count) break; float d=min(1.0,float(i)*stepSize);',
        'if(d>=airPomRecess(uv-shift*d,lod)){hi=d;break;} lo=d;}',
        'for(int i=0;i<7;i++){float m=(lo+hi)*0.5; if(m>=airPomRecess(uv-shift*m,lod))hi=m;else lo=m;}',
        'return vec3(clamp(uv-shift*hi,0.0,1.0),hi);',
        '}',
        '#else',
        '#define AIR_POM_SLOT_UV(uv,bit) uv',
        '#endif',
    ].join('\n');
}
