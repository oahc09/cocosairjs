export const FPS = 60;
export const CONTACT = 18;
export const HALO = [
    [0, 0],
    [6, 0.3],
    [12, 1],
    [18, 0.65],
    [36, 0],
];
export const RAIN_TICKS = [0, 17, 18, 19, 23, 36];
export const haloAt = (tick) => {
    for (let i = 1; i < HALO.length; i++) {
        const [a, x] = HALO[i - 1],
            [b, y] = HALO[i];
        if (tick <= b) return x + ((y - x) * Math.max(0, tick - a)) / (b - a);
    }
    return 0;
};
export function dropAt(tick) {
    const t = tick / FPS;
    return { x: -0.24 + 0.8 * t, y: tick === CONTACT ? 0 : 0.75 - t - 5 * t * t };
}
export function sampleRain(previous, tick) {
    // State follows a fixed replay; a preparation draw at the same tick is passive for simulation.
    return previous < CONTACT && tick >= CONTACT;
}
