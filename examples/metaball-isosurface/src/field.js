// The native fixture's compact ten-source potential plus rounded floor. Author the field only;
// AirMarchingMesh owns extraction, normals, index width, native buffer updates and disposal.
export function makeField(n, phase, seed, kind, drag) {
    const a0 = (seed - 7) * 0.031,
        balls = Array.from({ length: 10 }, (_, i) => {
            const angle = i * 2.399963229728653 + a0 + phase * 0.2;
            const r = 0.27 + 0.06 * Math.sin(i * 1.91 + phase + a0);
            return [
                Math.cos(angle) * r + (i === 0 ? drag[0] : 0),
                0.08 + 0.22 * Math.sin(i * 1.75 + phase + a0) + (i === 0 ? drag[1] : 0),
                Math.sin(angle) * r,
                0.065 + 0.015 * Math.cos(i * 2.2 + a0),
            ];
        });
    const data = new Float32Array(n ** 3),
        t = 2 / (n - 1);
    let idx = 0;
    for (let z = 0; z < n; z++)
        for (let y = 0; y < n; y++)
            for (let x = 0; x < n; x++, idx++) {
                const a = x * t - 1,
                    b = y * t - 1,
                    c = z * t - 1;
                const ground = (b + 0.43) ** 2 * 8 + (a * a + c * c) * 1.6;
                let v = Math.max(0, 0.19 / (0.055 + ground) - 0.35);
                if (kind === 'liquid') {
                    // Alternative bounded shallow meniscus. A travelling ripple decays towards the rim;
                    // thresholding changes its geometry, not its screen-space colour.
                    const dx = a - drag[0] * 0.45,
                        dz = c - drag[1] * 0.32,
                        r = Math.hypot(dx, dz);
                    const h =
                        -0.14 +
                        0.1 * Math.cos(10 * r - phase * 1.5 + a0) * Math.exp(-1.9 * r) +
                        0.055 * Math.sin(a * 6 + phase) * Math.cos(c * 5);
                    v += Math.max(0, 3.8 - ((b - h) * 6.8) ** 2 - (a * a * 0.95 + c * c * 1.2) * 2.7);
                } else {
                    for (let j = 0; j < 10; j++) {
                        const ball = balls[j],
                            dx = a - ball[0],
                            dy = b - ball[1],
                            dz = c - ball[2];
                        v += Math.max(0, ball[3] / (0.014 + dx * dx + dy * dy + dz * dz) - 0.3);
                    }
                }
                data[idx] = v - 2.15;
            }
    return data;
}
