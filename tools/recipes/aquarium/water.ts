import { depthFragment } from './depth';

// One explicit decoding and encoding boundary around the linear water model.
export const aquariumFragment = `
vec3 decodeSRGB(vec3 c) {
    return mix(pow((c + .055) / 1.055, vec3(2.4)), c / 12.92, lessThanEqual(c, vec3(.04045)));
}
vec3 encodeSRGB(vec3 c) {
    return mix(1.055 * pow(c, vec3(1./2.4)) - .055, 12.92 * c, lessThanEqual(c, vec3(.0031308)));
}
vec3 sampleLut(vec3 display) {
    float edge = float(textureSize(displayLut, 0).y);
    vec3 p = clamp(display, 0., 1.) * (edge-1.);
    float slice = floor(p.b);
    vec2 a = vec2((p.r + .5 + slice * edge)/(edge*edge), (p.g + .5)/edge);
    vec2 b = a + vec2(min(1.,edge-1.-slice)/edge,0.);
    return mix(texture(displayLut,a).rgb,texture(displayLut,b).rgb,fract(p.b));
}
vec3 unproject(vec2 uv, float depth) {
    vec4 h = mat4(inverse0, inverse1, inverse2, inverse3) * vec4(uv * 2.-1.,depth * 2.-1.,1.);
    return h.xyz / h.w;
}
// Clip the segment from the near plane to the visible surface against y <= surfaceY.
float waterPath(vec3 start,vec3 end) {
    float a = absorb.w-start.y, b = absorb.w-end.y;
    float fraction = min(a,b)>=0. ? 1. : clamp(max(a,b)/max(abs(a-b),1.e-6),0.,1.);
    return min(scatter.w, distance(start,end)*fraction);
}
vec2 wave(vec2 p, float t) {
    return vec2(sin(dot(p,vec2(3.1,1.7))+1.4*t)+.45*cos(dot(p,vec2(-5.,2.2))-t),
                cos(dot(p,vec2(1.2,-3.8))-.9*t)+.55*sin(dot(p,vec2(3.7,6.2))+1.2*t))*.64;
}
${depthFragment}
void main() {
    vec2 uv=v_uv;
    float z=texture(sceneDepth,uv).r;
    vec3 surface=unproject(uv,z);
    float thickness=waterPath(unproject(uv,0.),surface);
    vec4 color=texture(sceneColor,uv);
    if (thickness>0. || lens.z>0. || occlusion.z>0. || reflection.z>0.) {
        vec2 p=surface.xz+vec2(.27,.58)*surface.y;
        vec2 n=wave(p,control.x);
        if(thickness>0. && control.y>0.) {
            vec2 texel=1./vec2(textureSize(sceneColor,0));
            vec2 shifted=clamp(uv+texel*n*control.y*min(thickness,1.),texel*.5,1.-texel*.5);
            float z2=texture(sceneDepth,shifted).r;
            vec3 second=unproject(shifted,z2);
            float distance2=waterPath(unproject(shifted,0.),second);
            // Reject dry foreground leaks and large depth discontinuities.
            if(distance2>0. && abs(thickness-distance2)<max(.05,.2*thickness)) {
                color=texture(sceneColor,shifted);
                uv=shifted;
                surface=second;
                z=z2;
                thickness=distance2;
            }
        }
        vec3 radiance=depthLighting(decodeSRGB(color.rgb),uv,z,surface);
        if(z<1. && surface.y<absorb.w && control.z>0.) {
            vec2 focus=wave(1.8*p+.55*n,-.81*control.x);
            float beam=1.-smoothstep(0.,.22,abs(dot(n,focus)));
            radiance*=1.+control.z*beam*min(thickness,1.);
        }
        vec3 transmittance=exp(-absorb.rgb*thickness);
        color.rgb=encodeSRGB(mix(scatter.rgb,radiance,transmittance));
    }
    if(control.w>0.)color.rgb=mix(color.rgb,sampleLut(color.rgb),control.w);
    cc_FragColor=color;
}`;
