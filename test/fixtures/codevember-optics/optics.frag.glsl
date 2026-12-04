vec3 diagnoseSlab(float x, float incidentDegrees) {
    // Mode 0: air->dielectric->air with coplanar faces.
    // Mode 1: the exit's inward normal is inclined, forcing TIR above critical angle.
    float angle = radians(incidentDegrees);
    float eta = 1.5;
    vec3 incident = vec3(sin(angle), 0.0, -cos(angle));
    float tilt = x > 0.5 ? radians(35.0) : 0.0;
    vec3 inwardNormal = vec3(sin(tilt), 0.0, cos(tilt));
    AirDielectricPath path = airOpticsTraceDielectric(
        vec3(0.0), incident, vec3(0.0, 0.0, 1.0), vec3(0.0, 0.0, -0.8), inwardNormal, eta
    );
    return path.hit ? vec3(path.exitPosition.x, path.direction.x * 0.5 + 0.5, float(path.totalInternalReflection))
        : vec3(1.0, 0.0, 0.0);
}
void main() {
    vec2 uv = gl_FragCoord.xy / dimensions.xy;
    float mode = dimensions.z;
    if (mode > 2.5 && mode < 3.5) {
        cc_FragColor = vec4(diagnoseSlab(uv.x, planes.w), 1.0);
        return;
    }
    float rawDepth = texture(sceneDepth, uv).r;
    float receiverZ = airOpticsViewDepth(rawDepth, planes.x, planes.y);
    float gap = airOpticsReceiverGap(rawDepth, receiverZ, planes.z, dimensions.w);
    float mip = airOpticsFrostLod(gap, 5.0, 4.0);
    if (mode > 1.5 && mode < 2.5) {
        cc_FragColor = vec4(min(receiverZ / 10.0, 1.0), gap / 2.25, mip / 4.0, 1.0);
        return;
    }
    // Raw and uniform-frost controls distinguish depth influence from projection.
    bool insideResin = abs(gl_FragCoord.y - dimensions.y * 0.5) < 71.0
        && abs(abs(gl_FragCoord.x - dimensions.x * 0.5) - 160.0) < 48.0;
    float selectedMip = !insideResin || mode < 0.5 ? 0.0 : mode > 3.5 ? 2.0 : mip;
    cc_FragColor = vec4(textureLod(sceneColor, uv, selectedMip).rgb, 1.0);
}
