// Original ten sphere compact field plus rounded ground liquid skirt, deterministic seed.
export function field(n, phase = 0, kind = 'metaballs') {
    const result = new Float32Array(n * n * n);
    const balls = Array.from({ length: 10 }, (_, i) => {
        const a = i * 2.399963229728653,
            r = 0.27 + 0.06 * Math.sin(i * 1.91 + phase);
        return [
            Math.cos(a + phase * 0.2) * r,
            0.08 + 0.22 * Math.sin(i * 1.75 + phase),
            Math.sin(a + phase * 0.2) * r,
            0.065 + 0.015 * Math.cos(i * 2.2),
        ];
    });
    for (let z = 0; z < n; z++)
        for (let y = 0; y < n; y++)
            for (let x = 0; x < n; x++) {
                const a = (x * 2) / (n - 1) - 1,
                    b = (y * 2) / (n - 1) - 1,
                    c = (z * 2) / (n - 1) - 1;
                let v = 0;
                if (kind === 'wide') v = Math.sin(((z + 0.25) * Math.PI) / 2);
                else if (kind === 'empty') v = -1;
                else if (kind === 'sphere') v = 0.57 - Math.hypot(a - 0.037, b + 0.024, c - 0.016);
                else {
                    for (const [bx, by, bz, s] of balls) {
                        const dx = a - bx,
                            dy = b - by,
                            dz = c - bz;
                        v += Math.max(0, s / (0.014 + dx * dx + dy * dy + dz * dz) - 0.3);
                    }
                    // Smooth compact puddle; bounded in every axis, not a copied scene.
                    const ground = (b + 0.43) * (b + 0.43) * 8 + (a * a + c * c) * 1.6;
                    v += Math.max(0, 0.19 / (0.055 + ground) - 0.35);
                    v -= 2.15;
                }
                result[(z * n + y) * n + x] = v;
            }
    return result;
}
