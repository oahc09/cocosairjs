/* Copyright (c) 2026 oahc09@gmail.com. SPDX-License-Identifier: MIT */
import { intersect, OBB, Ray, Triangle } from '../../src/cocos/core/geometry';

describe('ray against closed OBB slabs', () => {
    const box = new OBB();
    const front = [new Triangle(-1, -1, -1, 1, -1, -1, 1, -1, 1), new Triangle(-1, -1, -1, 1, -1, 1, -1, -1, 1)];
    test.each([1, -1, 0, 1.125, -1.125])('parallel at x=%s agrees with the actual front face', (x) => {
        const ray = new Ray(x, -3, 0, -0, 1, 0);
        const faceHit = Math.max(...front.map((triangle) => intersect.rayTriangle(ray, triangle, true)));
        expect(faceHit).toBe(Math.abs(x) <= 1 ? 2 : 0);
        expect(intersect.rayOBB(ray, box)).toBe(faceHit);
    });
    test('parallel face in translated, quarter-turn non-cubic box', () => {
        const turned = new OBB(8, 4, 3, 2, 1, 3, 0, 1, 0, -1, 0, 0, 0, 0, 1);
        expect(intersect.rayOBB(new Ray(3, 6, 3, 1, 0, 0), turned)).toBe(4);
    });
    test('a parallel slab does not cap a distant hit', () => {
        expect(intersect.rayOBB(new Ray(0, -20000000, 0, 0, 1, 0), box)).toBe(19999999);
    });
    test('inside returns the forward exit; pointing away misses', () => {
        expect(intersect.rayOBB(new Ray(0, 0, 0, 0, -1, 0), box)).toBe(1);
        expect(intersect.rayOBB(new Ray(0, -3, 0, 0, -1, 0), box)).toBe(0);
    });
    test('nonparallel diagonal and signed direction preserve their entry', () => {
        expect(intersect.rayOBB(new Ray(3, -3, 3, -1, 1, -1), box)).toBe(2);
    });
    test('a stationary ray has no forward hit', () => {
        expect(intersect.rayOBB(new Ray(0, 0, 0, 0, 0, 0), box)).toBe(0);
    });
});
