// Directional albedo analytic fit: MaterialX mx_ggx_dir_albedo_analytic (Apache-2.0), inspected in BabylonJS PR19457 at e460f9fdb017e94d61baff6c57250ecb6f17e635. Numeric coefficients compared against independently sampled integration; this is not a GPU or engine material measurement.
// Independent GGX half-vector importance sampling of white Fresnel directional
// albedo. No engine shader or the fit enters the numerical reference.
function radicalInverse(i) {
    let p = 0,
        f = 0.5;
    while (i) {
        p += (i & 1) * f;
        i >>>= 1;
        f *= 0.5;
    }
    return p;
}
function ess(v, alpha, N = 65536) {
    const vx = Math.sqrt(1 - v * v);
    let sum = 0;
    for (let i = 0; i < N; i++) {
        const u = (i + 0.5) / N,
            phi = 2 * Math.PI * radicalInverse(i),
            ct = Math.sqrt((1 - u) / (1 + (alpha * alpha - 1) * u)),
            st = Math.sqrt(Math.max(0, 1 - ct * ct)),
            hx = st * Math.cos(phi),
            hy = st * Math.sin(phi),
            vh = v * ct + vx * hx;
        const lz = 2 * vh * ct - v;
        if (lz <= 0 || vh <= 0) continue;
        const lx = 2 * vh * hx - vx,
            ly = 2 * vh * hy;
        const Vis = 0.5 / (lz * Math.hypot(alpha * vx, 0, v) + v * Math.hypot(alpha * lx, alpha * ly, lz));
        sum += (Vis * lz * 4 * vh) / ct;
    }
    return sum / N;
}
function fit(x, y) {
    const x2 = x * x,
        y2 = y * y;
    const c = [
            [0.1003, 0.9345, 1, 1],
            [-0.6303, -2.323, -1.765, 0.2281],
            [9.748, 2.229, 8.263, 15.94],
            [-2.038, -3.748, 11.53, -55.83],
            [29.34, 1.424, 28.96, 13.08],
            [-8.245, -0.7684, -7.507, 41.26],
            [-26.44, 1.436, -36.11, 54.9],
            [19.99, 0.2913, 15.86, 300.2],
            [-5.448, 0.6286, 33.37, -285.1],
        ],
        w = [1, x, y, x * y, x2, y2, x2 * y, x * y2, x2 * y2];
    const t = [0, 1, 2, 3].map((k) => c.reduce((a, b, i) => a + b[k] * w[i], 0));
    return Math.min(1, Math.max(0.001, Math.max(0, Math.min(1, t[0] / t[2])) + Math.max(0, Math.min(1, t[1] / t[3]))));
}
const rows = [];
for (const v of [0.1, 0.3, 0.6, 1])
    for (const rough of [0.2, 0.4, 0.6, 0.8, 1]) {
        const e = ess(v, rough * rough),
            f = fit(v, rough * rough);
        rows.push({
            v,
            rough,
            reference: e,
            fit: f,
            relative: Math.abs(f - e) / e,
            compensatedWhite: e / f,
            dielFactor: 1 + 0.04 * (1 / f - 1),
        });
    }
if (rows.some((r) => r.relative > 0.025 || Math.abs(r.compensatedWhite - 1) > 0.025))
    throw Error('directional albedo numerical calibration exceeded 2.5%');
console.log(
    JSON.stringify(
        {
            samples: 65536,
            rows,
            maxRelative: Math.max(...rows.map((r) => r.relative)),
            maxEnergyError: Math.max(...rows.map((r) => Math.abs(r.compensatedWhite - 1))),
        },
        null,
        2,
    ),
);
