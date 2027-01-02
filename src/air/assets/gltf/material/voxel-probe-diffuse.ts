/** Static radiance L2 SH, same basis as the D12 reference. Apply cosine
 * convolution/π ONCE and replace rather than double-add base ambient diffuse. */
export const airVoxelProbeDiffuseShader = [
    '#if USE_AIR_VOXEL_PROBES',
    'vec3 airVoxelProbeMix(vec3 base,vec3 world,vec3 n){',
    'float strength=clamp(airVoxelProbeOrigin.w,0.0,1.0);if(strength<=0.0)return base;',
    'vec3 dim=airVoxelProbeDims.xyz;vec3 q=(world-airVoxelProbeOrigin.xyz)*airVoxelProbeInvStep.xyz;',
    'if(any(lessThan(q,vec3(-0.5)))||any(greaterThan(q,dim-0.5)))return base;',
    'q=clamp(q,vec3(0.0),dim-1.0);ivec3 a=ivec3(floor(q)),b=min(a+ivec3(1),ivec3(dim)-1);vec3 f=fract(q);',
    'n=normalize(n);float x=n.x,y=n.y,z=n.z;',
    'float sh[9];sh[0]=0.2820947918;sh[1]=0.4886025119*y*(2.0/3.0);sh[2]=0.4886025119*z*(2.0/3.0);sh[3]=0.4886025119*x*(2.0/3.0);',
    'sh[4]=1.0925484306*x*y*0.25;sh[5]=1.0925484306*y*z*0.25;sh[6]=0.9461746958*(z*z-1.0/3.0)*0.25;sh[7]=1.0925484306*x*z*0.25;sh[8]=0.5462742153*(x*x-y*y)*0.25;',
    'vec3 result=vec3(0.0);',
    'for(int i=0;i<8;i++){ivec3 pick=ivec3(i%2,(i/2)%2,i/4);vec3 w=mix(1.0-f,f,vec3(pick));float weight=w.x*w.y*w.z;if(weight<=0.0)continue;',
    'ivec3 p=ivec3(mix(vec3(a),vec3(b),vec3(pick)));int row=p.x+int(dim.x)*(p.y+int(dim.y)*p.z);vec3 rad=vec3(0.0);',
    'for(int k=0;k<9;k++){rad+=texelFetch(airVoxelProbeTex,ivec2(k,row),0).rgb*sh[k];}result+=rad*weight;}',
    'return mix(base,max(result,vec3(0.0)),strength);}',
    '#endif',
].join('\n');
