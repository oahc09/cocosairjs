// Independent directional-hemispherical GGX integration. Sample the anisotropic
// NDF via slope-space halfvectors, transform its density to outgoing-light
// directions with the reflection Jacobian. No runtime approximation coefficients.
const norm = (v) => {
    const n = Math.hypot(...v);
    return v.map((x) => x / n);
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function integral(roughness, metal, anisotropy, nv, viewAzimuth, n = 262144) {
    const az = (viewAzimuth * Math.PI) / 180,
        v = [Math.sqrt(1 - nv * nv) * Math.cos(az), Math.sqrt(1 - nv * nv) * Math.sin(az), nv];
    const ay = Math.max(0.002, roughness ** 2),
        ax = ay + (1 - ay) * anisotropy ** 2;
    const lambda = (w) => (Math.sqrt(1 + (ax * ax * w[0] * w[0] + ay * ay * w[1] * w[1]) / (w[2] * w[2])) - 1) / 2;
    const lv = lambda(v),
        f0 = 0.04 * (1 - metal) + metal;
    let unit = 0,
        weighted = 0;
    // A deterministic stratified radial schedule and van der Corput azimuth.
    for (let i = 0; i < n; i++) {
        let bits = i,
            rad = 0,
            w = 0.5;
        while (bits) {
            rad += (bits & 1) * w;
            bits >>>= 1;
            w *= 0.5;
        }
        const u = (i + 0.5) / n,
            r = Math.sqrt(u / (1 - u)),
            phi = 2 * Math.PI * rad;
        const h = norm([ax * r * Math.cos(phi), ay * r * Math.sin(phi), 1]),
            vh = dot(v, h);
        if (vh <= 0) continue;
        const l = h.map((x, k) => 2 * vh * x - v[k]);
        if (l[2] <= 0) continue;
        const g2 = 1 / (1 + lv + lambda(l)),
            contrib = (g2 * vh) / (nv * h[2]),
            f = f0 + (1 - f0) * Math.pow(1 - vh, 5);
        unit += contrib;
        weighted += contrib * f;
    }
    const ess = unit / n,
        singleSpec = weighted / n;
    return {
        samples: n,
        ax,
        ay,
        ess,
        singleSpec,
        unattenuatedLambert: 1 - metal,
        upperWithLambert: singleSpec + 1 - metal,
        // Unit F0 white conductor ideally returns exactly unit radiance under a white furnace when all orders are present.
        idealWhiteConductor: metal === 1 ? 1 : null,
    };
}
module.exports = { integral };
