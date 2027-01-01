/* Direct GGX multiple-scattering helper.
 * Directional albedo numeric fit: MaterialX mx_ggx_dir_albedo_analytic
 * (Apache-2.0), independently evaluated against 65,536-sample GGX quadrature
 * in tools/verify/upstream-ggx-energy-oracle.cjs. Reference also BabylonJS
 * e460f9fdb017e94d61baff6c57250ecb6f17e635.
 * Ess is white-Fresnel hemispherical directional albedo, not an IBL LUT.
 */
export const airDirectGGXShader = [
    '#if USE_AIR_DIRECT_MULTISCATTER || USE_AIR_RETROREFLECTION || USE_AIR_IBL_MULTISCATTER',
    'vec2 airGGXDirectionalAB(float x, float y) {',
    'x=clamp(x,0.1,1.0); y=clamp(y,0.002,1.0);',
    'float xx=x*x; float yy=y*y;',
    'vec4 a=vec4(0.1003,0.9345,1.0,1.0);',
    'a+=x*vec4(-0.6303,-2.323,-1.765,0.2281);',
    'a+=y*vec4(9.748,2.229,8.263,15.94);',
    'a+=x*y*vec4(-2.038,-3.748,11.53,-55.83);',
    'a+=xx*vec4(29.34,1.424,28.96,13.08);',
    'a+=yy*vec4(-8.245,-0.7684,-7.507,41.26);',
    'a+=xx*y*vec4(-26.44,1.436,-36.11,54.9);',
    'a+=x*yy*vec4(19.99,0.2913,15.86,300.2);',
    'a+=xx*yy*vec4(-5.448,0.6286,33.37,-285.1);',
    'vec2 p=clamp(a.xy/max(a.zw,vec2(1e-5)),0.0,1.0);',
    'return p;',
    '}',
    'float airDirectEss(float x,float y){vec2 p=airGGXDirectionalAB(x,y);return clamp(p.x+p.y,0.05,1.0);}',
    'float airDirectIsoDV(float alpha, vec3 n, vec3 h, vec3 v, vec3 l) {',
    'float nv=max(dot(n,v),0.0), nl=max(dot(n,l),0.0), nh=max(dot(n,h),0.0);',
    'if(nv<=0.0||nl<=0.0)return 0.0;',
    'float aa=alpha*alpha; float d=1.0+nh*nh*(aa-1.0);',
    'float D=aa/max(PI*d*d,1e-10);',
    'float vis=0.5/max(nl*sqrt(nv*nv+aa*(1.0-nv*nv))+nv*sqrt(nl*nl+aa*(1.0-nl*nl)),1e-6);',
    'return D*vis;',
    '}',
    'vec3 airDirectCompensation(vec3 f,float ess){return vec3(1.0)+clamp(f,0.0,1.0)*(1.0/max(ess,0.05)-1.0);}',
        '#if USE_AIR_IBL_MULTISCATTER',
    // Split sum multiple scattering (Fdez-Aguera), using the existing directional
    // GGX A/B fit rather than dividing the final rendered result by its brightness.
    // Single-scatter energy and the lost-energy series share the same A/B.
    'void airIBLMultipleScatter(vec2 ab,vec3 f0,vec3 f90,out vec3 single,out vec3 multiple){',
    'ab/=max(ab.x+ab.y,1.0);',
    'float ess=ab.x+ab.y;float ems=1.0-ess;',
    'single=f0*ab.x+f90*ab.y;',
    'vec3 favg=f0+(f90-f0)*(1.0/21.0);',
    'multiple=single*favg*ems/max(vec3(1.0)-favg*ems,vec3(1e-5));',
    '}',
    '#endif',
    '#endif',
].join('\n');
