/** Independently expressed Minimal Retroreflective Microfacet BRDF.
 * Khronos ratified KHR_materials_retroreflection, README blob 9ae9d6a7.
 * Vretro=2N(N dot V)-V: evaluate standard lobe twice, linearly mix the results.
 */
export const airRetroShader = [
    '#if USE_AIR_RETROREFLECTION',
    'vec3 airRetroFresnel(vec3 f0,vec3 f90,vec3 v,vec3 h){return f0+(f90-f0)*pow(1.0-clamp(dot(v,h),0.0,1.0),5.0);}',
    'void airRetroEvaluate(float rough,vec3 n,vec3 v,vec3 l,vec3 f0,vec3 f90,out vec3 spec,out float remaining){',
    'float alpha=max(rough*rough,0.002); vec3 vr=normalize(2.0*n*dot(n,v)-v);',
    'vec3 hv=l+v; vec3 hr=l+vr;',
    'hv=length(hv)>1e-6?normalize(hv):n; hr=length(hr)>1e-6?normalize(hr):n;',
    'vec3 f=airRetroFresnel(f0,f90,v,hv); vec3 fr=airRetroFresnel(f0,f90,vr,hr);',
    'float a=airDirectIsoDV(alpha,n,hv,v,l), ar=airDirectIsoDV(alpha,n,hr,vr,l);',
    'float proxyAlpha=alpha;',
    '#if USE_AIR_ANISOTROPY',
    'if(airAnisoStrength>0.0){a=airAnisoVisibility(rough,n,hv,v,l); ar=airAnisoVisibility(rough,n,hr,vr,l); proxyAlpha=sqrt(alpha*mix(alpha,1.0,airAnisoStrength*airAnisoStrength));}',
    '#endif',
    '#if USE_AIR_DIRECT_MULTISCATTER',
    'float ess=airDirectEss(clamp(dot(n,v),0.0,1.0),proxyAlpha);',
    'f*=airDirectCompensation(f,ess); fr*=airDirectCompensation(fr,ess);',
    '#endif',
    'float w=clamp(airRetroWeight,0.0,1.0); spec=mix(f*a,fr*ar,w);',
    'vec3 reflected=clamp(mix(f,fr,w),0.0,1.0); remaining=1.0-max(reflected.r,max(reflected.g,reflected.b));',
    '}',
    '#endif',
].join('\n');
