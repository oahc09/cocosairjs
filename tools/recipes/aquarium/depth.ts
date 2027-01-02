// Screen-space approximations using the source camera's color and depth.
export const depthFragment = `
vec3 worldAt(vec2 uv) {
    return unproject(uv, texture(sceneDepth, uv).r);
}
vec3 axisTangent(vec2 uv, vec2 delta, vec3 p) {
    vec3 forward = worldAt(uv + delta) - p;
    vec3 backward = p - worldAt(uv - delta);
    return dot(forward,forward) < dot(backward,backward) ? forward : backward;
}
vec3 surfaceNormal(vec2 uv, vec2 pixel, vec3 p, vec3 ray) {
    vec3 n = cross(axisTangent(uv,vec2(pixel.x,0.),p), axisTangent(uv,vec2(0.,pixel.y),p));
    if(dot(n,n)<1.e-20)return -ray;
    return faceforward(normalize(n), ray, n);
}
vec2 disk(int i) {
    float angle = float(i) * 2.39996323;
    return vec2(cos(angle),sin(angle))*sqrt((float(i)+.5)/16.);
}
vec3 defocus(vec3 scene, vec2 uv, vec2 pixel, float distanceToNear) {
    float radius = lens.z * smoothstep(0., lens.y, abs(distanceToNear-lens.x));
    if(radius < .5)return scene;
    vec3 sum = scene;
    for(int i=0;i<16;++i) {
        vec2 q = clamp(uv + radius*pixel*disk(i), .5*pixel, 1.-.5*pixel);
        sum += decodeSRGB(texture(sceneColor,q).rgb);
    }
    return sum / 17.;
}
float ambientOcclusion(vec2 uv, vec2 pixel, vec3 p, vec3 n) {
    float occluded = 0.;
    for(int i=0;i<16;++i) {
        vec2 q=uv + occlusion.x*pixel*disk(i);
        if(any(lessThan(q,vec2(0.))) || any(greaterThan(q,vec2(1.))))continue;
        float depth = texture(sceneDepth,q).r;
        if(depth>=1.)continue;
        vec3 d=unproject(q,depth)-p;
        float len=max(length(d),1.e-6);
        occluded += max(dot(n,d)/len-.05,0.) * (1.-smoothstep(0.,occlusion.y,len));
    }
    return clamp(1.-occlusion.z*occluded/16.,0.,1.);
}
vec3 reflectScreen(vec3 scene, vec2 uv, vec2 pixel, vec3 p, vec3 ray, vec3 n) {
    vec3 reflected=reflect(ray,n);
    mat4 vp=mat4(project0,project1,project2,project3);
    vec3 stepVector=reflected * (reflection.x/reflection.w);
    bool inFront=false;
    for(int i=1;i<=96;++i){
        if(float(i)>reflection.w)break;
        vec3 samplePoint=p+float(i)*stepVector;
        vec4 projected=vp*vec4(samplePoint,1.);
        if(projected.w<=0. || any(greaterThan(abs(projected.xyz),vec3(projected.w))))break;
        vec3 coord=projected.xyz/projected.w*.5+.5;
        if(length((coord.xy-uv)/pixel)<2.)continue;
        float depth=texture(sceneDepth,coord.xy).r;
        if(depth>=1.){inFront=false;continue;}
        vec3 visible=unproject(coord.xy,depth);
        float error=distance(visible,samplePoint);
        if(coord.z<depth){inFront=true;continue;}
        // A hit must cross a visible surface within the world-space thickness.
        // Skip self hits and reject jumps across depth discontinuities.
        if(inFront && error<=reflection.y && distance(visible,p)>reflection.y){
            return mix(scene,decodeSRGB(texture(sceneColor,coord.xy).rgb),reflection.z);
        }
        inFront=false;
    }
    return scene;
}
vec3 depthLighting(vec3 scene,vec2 uv,float z,vec3 p) {
    vec2 pixel=1./vec2(textureSize(sceneColor,0));
    vec3 segment=p-unproject(uv,0.);
    if(lens.z>0.)scene=defocus(scene,uv,pixel,length(segment));
    if(z>=1. || length(segment)<1.e-6 || (occlusion.z<=0. && reflection.z<=0.))return scene;
    vec3 ray=normalize(segment);
    vec3 n=surfaceNormal(uv,pixel,p,ray);
    if(occlusion.z>0.)scene*=ambientOcclusion(uv,pixel,p,n);
    if(reflection.z>0.)scene=reflectScreen(scene,uv,pixel,p,ray,n);
    return scene;
}`;
