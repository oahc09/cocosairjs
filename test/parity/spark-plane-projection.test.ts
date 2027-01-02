// Run with test/spark-math-parity.jest.config.js; Three.js is an isolated test oracle, not a runtime dependency.
import { Vector3 as Reference } from 'three';
import { Vector3 } from '../../src/air/spark/spark-math';

test('Spark plane projection agrees with Three.js for 256 reproducible input pairs', () => {
    let seed = 170;
    const sample = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return (seed / 0x100000000) * 16 - 8;
    };
    for (let i = 0; i < 256; ++i) {
        const v = new Vector3(sample(), sample(), sample());
        const n = new Vector3(sample(), sample(), sample());
        const expected = new Reference(v.x, v.y, v.z).projectOnPlane(new Reference(n.x, n.y, n.z));
        expect(v.projectOnPlane(n)).toBe(v);
        expect(v.x).toBeCloseTo(expected.x, 12);
        expect(v.y).toBeCloseTo(expected.y, 12);
        expect(v.z).toBeCloseTo(expected.z, 12);
    }
});
