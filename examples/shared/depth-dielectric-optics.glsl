// Standard perspective WebGL depth, non-reversed, positive view distances.
float airOpticsViewDepth(float depth, float zNear, float zFar) {
    return zNear * zFar / (zFar - depth * (zFar - zNear));
}

// Use the same receiver UV for color and depth. Invalid/foreground/sky hits
// contribute no additional blur. Limit any screen-space gap to the material's
// nominal thickness along the view axis.
float airOpticsReceiverGap(float rawDepth, float receiverZ, float frontZ, float maximumGap) {
    bool validHit = rawDepth < 0.999999 && receiverZ > frontZ + 0.001;
    return validHit ? min(receiverZ - frontZ, max(0.0, maximumGap)) : 0.0;
}

float airOpticsFrostLod(float gap, float footprintPerUnit, float maximumLod) {
    return clamp(log2(max(1.0, footprintPerUnit * gap)), 0.0, maximumLod);
}

struct AirDielectricPath {
    vec3 exitPosition;
    vec3 direction;
    float distanceInside;
    bool totalInternalReflection;
    bool hit;
};

// A ray enters a convex dielectric through the entry plane and intersects a
// supplied exit plane. The normals point into the incident medium at their
// respective interfaces; inputs must be unit vectors, and ior >= 1.
// Returns a reflected direction on TIR. Does not trace later internal bounces.
AirDielectricPath airOpticsTraceDielectric(
    vec3 entry, vec3 incident, vec3 entryNormal, vec3 exitPlanePoint, vec3 exitInwardNormal,
    float ior
) {
    AirDielectricPath result = AirDielectricPath(entry, incident, 0.0, false, false);
    vec3 inside = refract(incident, entryNormal, 1.0 / ior);
    float denom = dot(inside, exitInwardNormal);
    if (denom >= -0.000001) return result;
    float travel = dot(exitPlanePoint - entry, exitInwardNormal) / denom;
    if (travel <= 0.0) return result;
    result.exitPosition = entry + travel * inside;
    result.distanceInside = travel;
    vec3 outgoing = refract(inside, exitInwardNormal, ior);
    result.totalInternalReflection = dot(outgoing, outgoing) < 0.000001;
    result.direction = result.totalInternalReflection ? reflect(inside, exitInwardNormal) : outgoing;
    result.hit = true;
    return result;
}
