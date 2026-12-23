// Small independent deterministic teaching game. Collect the three crystals from left to right.
export const initial = () => ({ version: 1, position: 0, score: 0 });
export function valid(s) {
    return (
        !!s &&
        s.version === 1 &&
        Number.isInteger(s.position) &&
        s.position >= 0 &&
        s.position <= 3 &&
        Number.isInteger(s.score) &&
        s.score >= s.position &&
        s.score <= 3
    );
}
export function move(s, delta) {
    if (!valid(s) || ![-1, 1].includes(delta)) throw Error('Invalid move');
    if (s.score === 3) return s;
    const position = Math.min(3, Math.max(0, s.position + delta));
    return { version: 1, position, score: Math.max(s.score, position) };
}
