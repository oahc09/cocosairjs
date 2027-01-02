/*
 Copyright (c) 2020-2023 Xiamen Yaji Software Co., Ltd.

 https://www.cocos.com/

 Permission is hereby granted, free of charge, to any person obtaining a copy
 of this software and associated documentation files (the "Software"), to deal
 in the Software without restriction, including without limitation the rights to
 use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
 of the Software, and to permit persons to whom the Software is furnished to do so,
 subject to the following conditions:

 The above copyright notice and this permission notice shall be included in
 all copies or substantial portions of the Software.

 THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 THE SOFTWARE.
*/

import { EPSILON, Mat3, v3, Vec3 } from '../math';
import { AABB } from './aabb';
import { Capsule } from './capsule';
import * as distance from './distance';
import { ShapeType } from './enums';
import { Frustum } from './frustum';
import { Line } from './line';
import { OBB } from './obb';
import { Plane } from './plane';
import { Ray } from './ray';
import { Sphere } from './sphere';
import { Triangle } from './triangle';
import { IVec3Like } from '../math/type-define';
import type { RenderingSubMesh }  from '../../asset/assets';
import type { IRaySubMeshOptions, IRayModelOptions, IRayMeshOptions } from './spec';
import type { Model } from '../../render-scene/scene';
import type { Mesh } from '../../3d';

const vec3SquaredDistance = Vec3.squaredDistance;
const vec3Subtract = Vec3.subtract;
const vec3Dot = Vec3.dot;
const vec3Set = Vec3.set;
const vec3Cross = Vec3.cross;
const vec3MultiplyScalar = Vec3.multiplyScalar;
const vec3Add = Vec3.add;
const vec3ScaleAndAdd = Vec3.scaleAndAdd;
const mathMax = Math.max;
const mathMin = Math.min;
const mathAbs = Math.abs;

/**
 * @en
 * ray-plane intersect detect.
 * @zh
 * 射线与平面的相交性检测。
 * @param ray @zh 要测试的射线。 @en The ray to test.
 * @param plane @zh 要测试的平面。 @en The plane to test.
 * @returns @zh 如果没有相交，返回 0 ，否则返回非 0。 @en zero if no intersection, otherwise returns a non-zero value.
 */
const rayPlane = (function () {
    return function (ray: Ray, plane: Plane): number {
        const denom = vec3Dot(ray.d, plane.n);
        if (mathAbs(denom) < Number.EPSILON) { return 0; }
        const d = distance.point_plane(ray.o, plane);
        const t = -d / denom;
        if (t < 0) { return 0; }
        return t;
    };
}());

// based on http://fileadmin.cs.lth.se/cs/Personal/Tomas_Akenine-Moller/raytri/
/**
 * @en
 * ray-triangle intersect detect.
 * @zh
 * 射线与三角形的相交性检测。
 * @param ray @zh 要测试的射线。 @en The ray to test.
 * @param triangle @zh 用来测试三角形。 @en The triangle to test.
 * @param doubleSided @zh 要测试的三角形是否为双面。 @en Indicates whether the triangle to test is double sided.
 * @returns @zh 0 或 非 0，0 表示没有相交。@en 0 or not 0, 0 indicates there is no intersection.
 */
const rayTriangle = (function (): (ray: Ray, triangle: Triangle, doubleSided?: boolean) => number {
    const ab = v3();
    const ac = v3();
    const pvec = v3();
    const tvec = v3();
    const qvec = v3();

    return function (ray: Ray, triangle: Triangle, doubleSided?: boolean): number {
        vec3Subtract(ab, triangle.b, triangle.a);
        vec3Subtract(ac, triangle.c, triangle.a);

        vec3Cross(pvec, ray.d, ac);
        const det = vec3Dot(ab, pvec);

        // 1. det < eps && det > -eps && doubleSided
        // 2. det < eps && !doubleSided
        // if true, the ray is parallel to the triangle plane
        if (det < Number.EPSILON && (!doubleSided || det > -Number.EPSILON)) { return 0; }

        const inv_det = 1 / det;

        vec3Subtract(tvec, ray.o, triangle.a);
        const u = vec3Dot(tvec, pvec) * inv_det;
        // enlargeCoeff 1.0, compare uvLimits, if true, the ray is outside the triangle
        if (u < 0 || u > 1) { return 0; }

        vec3Cross(qvec, tvec, ab);
        const v = vec3Dot(ray.d, qvec) * inv_det;
        // if true, the ray is outside the triangle
        if (v < 0 || u + v > 1) { return 0; }

        const t = vec3Dot(ac, qvec) * inv_det;
        return t < 0 ? 0 : t;
    };
}());

/**
 * @en
 * ray-sphere intersect detect.
 * @zh
 * 射线和球的相交性检测。
 * @param ray @zh 要测试的射线。 @en The ray to test.
 * @param sphere @zh 要测试的球。 @en The sphere to test.
 * @returns @zh 如果没有相交，返回 0 ，否则返回非 0。 @en zero if no intersection, otherwise returns a non-zero value.
 */
const raySphere = (function (): (ray: Ray, sphere: Sphere) => number {
    const e = v3();
    return function (ray: Ray, sphere: Sphere): number {
        const r = sphere.radius;
        const c = sphere.center;
        const o = ray.o;
        const d = ray.d;
        const rSq = r * r;
        vec3Subtract(e, c, o);
        const eSq = e.lengthSqr();

        const aLength = vec3Dot(e, d); // assume ray direction already normalized
        const fSq = rSq - (eSq - aLength * aLength);
        if (fSq < 0) { return 0; }

        const f = Math.sqrt(fSq);
        const t = eSq < rSq ? aLength + f : aLength - f;
        if (t < 0) { return 0; }
        return t;
    };
}());

/**
 * @en
 * ray-aabb intersect detect.
 * @zh
 * 射线和轴对齐包围盒的相交性检测。
 * @param ray @zh 要测试的射线。 @en The ray to test.
 * @param aabb @zh 要测试的 AABB。 @en The aabb to test.
 * @returns @zh 如果没有相交，返回 0 ，否则返回非 0。 @en zero if no intersection, otherwise returns a non-zero value.
 */
const rayAABB = (function (): (ray: Ray, aabb: AABB) => number {
    const min = v3();
    const max = v3();
    return function (ray: Ray, aabb: AABB): number {
        vec3Subtract(min, aabb.center, aabb.halfExtents);
        vec3Add(max, aabb.center, aabb.halfExtents);
        return rayAABB2(ray, min, max);
    };
}());

/** @internal Shared by primitive and mesh picking; not re-exported from the geometry API. */
export function rayAABB2 (ray: Ray, min: IVec3Like, max: IVec3Like): number {
    const o = ray.o; const d = ray.d;
    const px = d.x === 0; const py = d.y === 0; const pz = d.z === 0;

    // A parallel ray must already lie in the closed slab. If it does, the slab
    // does not constrain the interval (including either face and negative zero).
    if ((px && (o.x < min.x || o.x > max.x))
        || (py && (o.y < min.y || o.y > max.y))
        || (pz && (o.z < min.z || o.z > max.z))
        || (px && py && pz)) { return 0; }
    const t1 = px ? -Infinity : (min.x - o.x) / d.x;
    const t2 = px ? Infinity : (max.x - o.x) / d.x;
    const t3 = py ? -Infinity : (min.y - o.y) / d.y;
    const t4 = py ? Infinity : (max.y - o.y) / d.y;
    const t5 = pz ? -Infinity : (min.z - o.z) / d.z;
    const t6 = pz ? Infinity : (max.z - o.z) / d.z;
    const tmin = mathMax(mathMax(mathMin(t1, t2), mathMin(t3, t4)), mathMin(t5, t6));
    const tmax = mathMin(mathMin(mathMax(t1, t2), mathMax(t3, t4)), mathMax(t5, t6));
    if (tmax < 0 || tmin > tmax) { return 0; }
    return tmin > 0 ? tmin : tmax; // ray origin inside aabb
}

/**
 * @en
 * ray-obb intersect detect.
 * @zh
 * 射线和 OBB 的相交性检测。
 * @param ray @zh 要测试的射线。 @en The ray to test.
 * @param obb @zh 要测试的 OBB。 @en The OBB to test.
 * @returns @zh 如果没有相交，返回 0 ，否则返回非 0。 @en zero if no intersection, otherwise returns a non-zero value.
 */
const rayOBB = (function (): (ray: Ray, obb: OBB) => number {
    let center = v3();
    let o = v3();
    let d = v3();
    const X = v3();
    const Y = v3();
    const Z = v3();
    const p = v3();
    const size = new Array<number>(3);
    const f = new Array<number>(3);
    const e = new Array<number>(3);

    return function (ray: Ray, obb: OBB): number {
        const halfExtents = obb.halfExtents;
        const orientation = obb.orientation;

        size[0] = halfExtents.x;
        size[1] = halfExtents.y;
        size[2] = halfExtents.z;
        center = obb.center;
        o = ray.o;
        d = ray.d;

        vec3Set(X, orientation.m00, orientation.m01, orientation.m02);
        vec3Set(Y, orientation.m03, orientation.m04, orientation.m05);
        vec3Set(Z, orientation.m06, orientation.m07, orientation.m08);
        vec3Subtract(p, center, o);

        // The cos values of the ray on the X, Y, Z
        f[0] = vec3Dot(X, d);
        f[1] = vec3Dot(Y, d);
        f[2] = vec3Dot(Z, d);

        // The projection length of P on X, Y, Z
        e[0] = vec3Dot(X, p);
        e[1] = vec3Dot(Y, p);
        e[2] = vec3Dot(Z, p);

        let tmin = -Infinity;
        let tmax = Infinity;
        for (let i = 0; i < 3; ++i) {
            if (f[i] === 0) {
                if (e[i] < -size[i] || e[i] > size[i]) {
                    return 0;
                }
                // Inside or on a parallel slab: it imposes no limit on the interval.
                continue;
            }
            const t0 = (e[i] - size[i]) / f[i];
            const t1 = (e[i] + size[i]) / f[i];
            tmin = mathMax(tmin, mathMin(t0, t1));
            tmax = mathMin(tmax, mathMax(t0, t1));
            if (tmax < 0 || tmin > tmax) {
                return 0;
            }
        }
        // No finite exit for a stationary ray.
        return tmin > 0 ? tmin : (tmax < Infinity ? tmax : 0);
    };
}());

/**
 * @en
 * ray-capsule intersect detect.
 * @zh
 * 射线和胶囊体的相交性检测。
 * @param ray @zh 要测试的射线。 @en The ray to test.
 * @param capsule @zh 要测试的胶囊体。 @en The capsule to test.
 * @returns @zh 如果没有相交，返回 0 ，否则返回非 0。 @en zero if no intersection, otherwise returns a non-zero value.
 */
const rayCapsule = (function (): (ray: Ray, capsule: Capsule) => number {
    const axis = v3();
    const direction = v3();
    const offset = v3();
    const crossD = v3();
    const crossO = v3();
    const sphere = new Sphere();

    // A full endpoint sphere includes a surface buried inside the capsule. Only
    // admit roots on its outward hemisphere, including the shared rim.
    function capHit (origin: Vec3, center: Vec3, radiusSq: number, axialOrigin: number, axialDir: number): number {
        vec3Subtract(offset, center, origin);
        const along = vec3Dot(offset, direction);
        const delta = radiusSq - vec3Cross(crossO, offset, direction).lengthSqr();
        if (delta < 0) { return Infinity; }
        const span = Math.sqrt(delta);
        const entry = along - span;
        if (entry >= 0 && axialOrigin + entry * axialDir >= 0) { return entry; }
        const exit = along + span;
        return exit >= 0 && axialOrigin + exit * axialDir >= 0 ? exit : Infinity;
    }

    return function (ray: Ray, capsule: Capsule): number {
        if (ray.d.lengthSqr() === 0) { return 0; }
        const A = capsule.ellipseCenter0;
        const B = capsule.ellipseCenter1;
        vec3Subtract(axis, B, A);
        const axisSq = axis.lengthSqr();
        if (axisSq < EPSILON * EPSILON) {
            sphere.radius = capsule.radius;
            sphere.center.set(A);
            return intersect.raySphere(ray, sphere);
        }

        Vec3.normalize(direction, ray.d);
        vec3Subtract(offset, ray.o, A);
        const axialOrigin = vec3Dot(offset, axis);
        const axialDir = vec3Dot(direction, axis);
        const radiusSq = capsule.radius * capsule.radius;
        const a = vec3Cross(crossD, direction, axis).lengthSqr();
        let nearest = Infinity;
        if (a > 0) {
            vec3Cross(crossO, offset, axis);
            const b = vec3Dot(crossD, crossO);
            const c = crossO.lengthSqr() - radiusSq * axisSq;
            const delta = b * b - a * c;
            if (delta < 0) { return 0; } // The entire capsule lies within the infinite cylinder.
            const span = Math.sqrt(delta);
            const entry = (-b - span) / a;
            const entryAxis = axialOrigin + entry * axialDir;
            if (entry >= 0 && entryAxis >= 0 && entryAxis <= axisSq) { return entry; }
            const exit = (-b + span) / a;
            const exitAxis = axialOrigin + exit * axialDir;
            if (exit >= 0 && exitAxis >= 0 && exitAxis <= axisSq) { nearest = exit; }
        }

        nearest = mathMin(nearest, capHit(ray.o, A, radiusSq, -axialOrigin, -axialDir),
            capHit(ray.o, B, radiusSq, axialOrigin - axisSq, axialDir));
        return nearest < Infinity ? nearest : 0;
    };
}());

/**
 * @en
 * line-plane intersect detect.
 * @zh
 * 线段与平面的相交性检测。
 * @param line @zh 要测试的线段。 @en The line to test.
 * @param plane @zh 要测试的平面。 @en The plane to test.
 * @returns @zh 如果没有相交，返回 0 ，否则返回非 0。 @en zero if no intersection, otherwise returns a non-zero value.
 */
const linePlane = (function (): (line: Line, plane: Plane) => number {
    const ab = v3();

    return function (line: Line, plane: Plane): number {
        vec3Subtract(ab, line.e, line.s);
        const t = -distance.point_plane(line.s, plane) / vec3Dot(ab, plane.n);
        if (t < 0 || t > 1) { return 0; }
        return t;
    };
}());

/**
 * @en
 * line-triangle intersect detect.
 * @zh
 * 线段与三角形的相交性检测。
 * @param line @zh 线段 @en The line to test.
 * @param triangle @zh 三角形 @en The triangle to test.
 * @param outPt @zh 可选，相交点 @en Optional out param, indicates the intersection point.
 * @returns @zh 如果没有相交，返回 0 ，否则返回非 0。 @en zero if no intersection, otherwise returns a non-zero value.
 */
const lineTriangle = (function (): (line: Line, triangle: Triangle, outPt?: Vec3) => number {
    const ab = v3();
    const ac = v3();
    const qp = v3();
    const ap = v3();
    const n = v3();
    const e = v3();

    return function (line: Line, triangle: Triangle, outPt?: Vec3): number {
        vec3Subtract(ab, triangle.b, triangle.a);
        vec3Subtract(ac, triangle.c, triangle.a);
        vec3Subtract(qp, line.s, line.e);

        vec3Cross(n, ab, ac);
        const det = vec3Dot(qp, n);

        if (det <= 0.0) {
            return 0;
        }

        vec3Subtract(ap, line.s, triangle.a);
        const t = vec3Dot(ap, n);
        if (t < 0 || t > det) {
            return 0;
        }

        vec3Cross(e, qp, ap);
        let v = vec3Dot(ac, e);
        if (v < 0 || v > det) {
            return 0;
        }

        let w = -vec3Dot(ab, e);
        if (w < 0.0 || v + w > det) {
            return 0;
        }

        if (outPt) {
            const invDet = 1.0 / det;
            v *= invDet;
            w *= invDet;
            const u = 1.0 - v - w;

            // outPt = u*a + v*d + w*c;
            vec3Set(
                outPt,
                triangle.a.x * u + triangle.b.x * v + triangle.c.x * w,
                triangle.a.y * u + triangle.b.y * v + triangle.c.y * w,
                triangle.a.z * u + triangle.b.z * v + triangle.c.z * w,
            );
        }

        return 1;
    };
}());

const r_t = new Ray();
/**
 * @en
 * line-aabb intersect detect.
 * @zh
 * 线段与轴对齐包围盒的相交性检测
 * @param line @zh 线段 @en The line to test
 * @param aabb @zh 轴对齐包围盒 @en The aabb to test
 * @returns @zh 如果没有相交，返回 0 ，否则返回非 0。 @en zero if no intersection, otherwise returns a non-zero value.no intersection
 */
function lineAABB (line: Line, aabb: AABB): number {
    r_t.o.set(line.s);
    vec3Subtract(r_t.d, line.e, line.s);
    r_t.d.normalize();
    const min = rayAABB(r_t, aabb);
    const len = line.length();
    if (min <= len) {
        return min;
    } else {
        return 0;
    }
}

/**
 * @en
 * line-obb intersect detect.
 * @zh
 * 线段与OBB的相交性检测。
 * @param line @zh 线段 @en The line to test.
 * @param obb @zh OBB @en The OBB to test.
 * @returns @zh 如果没有相交，返回 0 ，否则返回非 0。 @en zero if no intersection, otherwise returns a non-zero value.no intersection
 */
function lineOBB (line: Line, obb: OBB): number {
    r_t.o.set(line.s);
    vec3Subtract(r_t.d, line.e, line.s);
    r_t.d.normalize();
    const min = rayOBB(r_t, obb);
    const len = line.length();
    if (min <= len) {
        return min;
    } else {
        return 0;
    }
}

/**
 * @en
 * line-sphere intersect detect.
 * @zh
 * 线段与球的相交性检测
 * @param line @zh 线段 @en The line to test
 * @param sphere @zh 球 @en The sphere to test
 * @returns @zh 如果没有相交，返回 0 ，否则返回非 0。 @en zero if no intersection, otherwise returns a non-zero value.no intersection
 */
function lineSphere (line: Line, sphere: Sphere): number {
    r_t.o.set(line.s);
    vec3Subtract(r_t.d, line.e, line.s);
    r_t.d.normalize();
    const min = raySphere(r_t, sphere);
    const len = line.length();
    if (min <= len) {
        return min;
    } else {
        return 0;
    }
}

/**
 * @en
 * aabb-aabb intersect detect.
 * @zh
 * 轴对齐包围盒和轴对齐包围盒的相交性检测。
 * @param aabb1 @zh 轴对齐包围盒1 @en aabb 1 to test
 * @param aabb2 @zh 轴对齐包围盒2 @en aabb 2 to test
 * @returns @zh 如果没有相交，返回 0 ，否则返回非 0。 @en zero if no intersection, otherwise returns a non-zero value.no intersection
 */
const aabbWithAABB = (function (): (aabb1: AABB, aabb2: AABB) => boolean {
    const aMin = v3();
    const aMax = v3();
    const bMin = v3();
    const bMax = v3();
    return function (aabb1: AABB, aabb2: AABB): boolean {
        vec3Subtract(aMin, aabb1.center, aabb1.halfExtents);
        vec3Add(aMax, aabb1.center, aabb1.halfExtents);
        vec3Subtract(bMin, aabb2.center, aabb2.halfExtents);
        vec3Add(bMax, aabb2.center, aabb2.halfExtents);
        return (aMin.x <= bMax.x && aMax.x >= bMin.x)
            && (aMin.y <= bMax.y && aMax.y >= bMin.y)
            && (aMin.z <= bMax.z && aMax.z >= bMin.z);
    };
}());

function getAABBVertices (min: Vec3, max: Vec3, out: Vec3[]): void {
    vec3Set(out[0], min.x, max.y, max.z);
    vec3Set(out[1], min.x, max.y, min.z);
    vec3Set(out[2], min.x, min.y, max.z);
    vec3Set(out[3], min.x, min.y, min.z);
    vec3Set(out[4], max.x, max.y, max.z);
    vec3Set(out[5], max.x, max.y, min.z);
    vec3Set(out[6], max.x, min.y, max.z);
    vec3Set(out[7], max.x, min.y, min.z);
}

function getOBBVertices (c: Vec3, e: Vec3, a1: Vec3, a2: Vec3, a3: Vec3, out: Vec3[]): void {
    vec3Set(
        out[0],
        c.x + a1.x * e.x + a2.x * e.y + a3.x * e.z,
        c.y + a1.y * e.x + a2.y * e.y + a3.y * e.z,
        c.z + a1.z * e.x + a2.z * e.y + a3.z * e.z,
    );
    vec3Set(
        out[1],
        c.x - a1.x * e.x + a2.x * e.y + a3.x * e.z,
        c.y - a1.y * e.x + a2.y * e.y + a3.y * e.z,
        c.z - a1.z * e.x + a2.z * e.y + a3.z * e.z,
    );
    vec3Set(
        out[2],
        c.x + a1.x * e.x - a2.x * e.y + a3.x * e.z,
        c.y + a1.y * e.x - a2.y * e.y + a3.y * e.z,
        c.z + a1.z * e.x - a2.z * e.y + a3.z * e.z,
    );
    vec3Set(
        out[3],
        c.x + a1.x * e.x + a2.x * e.y - a3.x * e.z,
        c.y + a1.y * e.x + a2.y * e.y - a3.y * e.z,
        c.z + a1.z * e.x + a2.z * e.y - a3.z * e.z,
    );
    vec3Set(
        out[4],
        c.x - a1.x * e.x - a2.x * e.y - a3.x * e.z,
        c.y - a1.y * e.x - a2.y * e.y - a3.y * e.z,
        c.z - a1.z * e.x - a2.z * e.y - a3.z * e.z,
    );
    vec3Set(
        out[5],
        c.x + a1.x * e.x - a2.x * e.y - a3.x * e.z,
        c.y + a1.y * e.x - a2.y * e.y - a3.y * e.z,
        c.z + a1.z * e.x - a2.z * e.y - a3.z * e.z,
    );
    vec3Set(
        out[6],
        c.x - a1.x * e.x + a2.x * e.y - a3.x * e.z,
        c.y - a1.y * e.x + a2.y * e.y - a3.y * e.z,
        c.z - a1.z * e.x + a2.z * e.y - a3.z * e.z,
    );
    vec3Set(
        out[7],
        c.x - a1.x * e.x - a2.x * e.y + a3.x * e.z,
        c.y - a1.y * e.x - a2.y * e.y + a3.y * e.z,
        c.z - a1.z * e.x - a2.z * e.y + a3.z * e.z,
    );
}

function getInterval (vertices: IVec3Like[], axis: Vec3): number[] {
    let min = vec3Dot(axis, vertices[0]);
    let max = min;
    for (let i = 1; i < 8; ++i) {
        const projection = vec3Dot(axis, vertices[i]);
        min = (projection < min) ? projection : min;
        max = (projection > max) ? projection : max;
    }
    return [min, max];
}

/**
 * @en
 * aabb-obb intersect detect.
 * @zh
 * 轴对齐包围盒和OBB的相交性检测。
 * @param aabb @zh 轴对齐包围盒 @en The aabb to test
 * @param obb @zh OBB @en The OBB to test
 * @returns @zh 如果没有相交，返回 0 ，否则返回非 0。 @en zero if no intersection, otherwise returns a non-zero value.no intersection
 */
const aabbWithOBB = (function (): (aabb: AABB, obb: OBB) => number {
    const test = new Array<Vec3>(15);
    for (let i = 0; i < 15; i++) {
        test[i] = v3();
    }
    const vertices = new Array<Vec3>(8);
    const vertices2 = new Array<Vec3>(8);
    for (let i = 0; i < 8; i++) {
        vertices[i] = v3();
        vertices2[i] = v3();
    }
    const min = v3();
    const max = v3();
    return function (aabb: AABB, obb: OBB): number {
        const orientation = obb.orientation;
        vec3Set(test[0], 1, 0, 0);
        vec3Set(test[1], 0, 1, 0);
        vec3Set(test[2], 0, 0, 1);
        vec3Set(test[3], orientation.m00, orientation.m01, orientation.m02);
        vec3Set(test[4], orientation.m03, orientation.m04, orientation.m05);
        vec3Set(test[5], orientation.m06, orientation.m07, orientation.m08);

        for (let i = 0; i < 3; ++i) { // Fill out rest of axis
            vec3Cross(test[6 + i * 3 + 0], test[i], test[3]);
            vec3Cross(test[6 + i * 3 + 1], test[i], test[4]);
            vec3Cross(test[6 + i * 3 + 1], test[i], test[5]);
        }

        vec3Subtract(min, aabb.center, aabb.halfExtents);
        vec3Add(max, aabb.center, aabb.halfExtents);
        getAABBVertices(min, max, vertices);
        getOBBVertices(obb.center, obb.halfExtents, test[3], test[4], test[5], vertices2);

        for (let j = 0; j < 15; ++j) {
            const a = getInterval(vertices, test[j]);
            const b = getInterval(vertices2, test[j]);
            if (b[0] > a[1] || a[0] > b[1]) {
                return 0; // Seperating axis found
            }
        }

        return 1;
    };
}());

/**
 * @en
 * aabb-plane intersect detect.
 * @zh
 * 轴对齐包围盒和平面的相交性检测。
 * @param aabb @zh 轴对齐包围盒 @en The aabb to test
 * @param plane @zh 平面 @en The plane to test
 * @returns @zh 检测结果, 包含为 -1, 不包含为 0, 相交为 1 @en Test result, inside(back) = -1, outside(front) = 0, intersect = 1
 */
const aabbPlane = function (aabb: AABB, plane: Plane): number {
    const aabbHalfExtents = aabb.halfExtents;
    const planeN = plane.n;
    const r = aabbHalfExtents.x * mathAbs(planeN.x)
        + aabbHalfExtents.y * mathAbs(planeN.y)
        + aabbHalfExtents.z * mathAbs(planeN.z);
    const dot = vec3Dot(planeN, aabb.center);
    if (dot + r < plane.d) { return -1; } else if (dot - r > plane.d) { return 0; }
    return 1;
};

/**
 * @en
 * aabb-frustum intersect detect, faster but has false positive corner cases.
 * @zh
 * 轴对齐包围盒和锥台相交性检测，速度快，但有错误情况。
 * @param aabb @zh 轴对齐包围盒 @en The aabb to test
 * @param frustum @zh 锥台 @en The frustum to test
 * @returns @zh 如果没有相交，返回 0 ，否则返回非 0。 @en zero if no intersection, otherwise returns a non-zero value.no intersection
 */
const aabbFrustum = function (aabb: AABB, frustum: Readonly<Frustum>): number {
    const frustumPlanes = frustum.planes;
    for (let i = 0; i < frustumPlanes.length; i++) {
        // frustum plane normal points to the inside
        if (aabbPlane(aabb, frustumPlanes[i]) === -1) {
            return 0;
        }
    } // completely outside
    return 1;
};

/**
 * @en
 * aabb-frustum intersect detect, faster but false while frustum is completely inside the aabb.
 * @zh
 * 轴对齐包围盒和锥台的相交性检测。速度快，但是当锥台完全在aabb中时就会判断出错。
 * @param {AABB} aabb 轴对齐包围盒
 * @param {Frustum} frustum 锥台
 * @returns {number} aabb completely inside the frustum = 1, otherwise = 0
 */
const aabbFrustumCompletelyInside = function (aabb: AABB, frustum: Readonly<Frustum>): number {
    const frustumPlanes = frustum.planes;
    for (let i = 0; i < frustumPlanes.length; i++) {
        // frustum plane normal points to the inside
        if (aabbPlane(aabb, frustumPlanes[i]) !== 0) {
            return 0;
        }
    } // completely inside
    return 1;
};

// https://cesium.com/blog/2017/02/02/tighter-frustum-culling-and-why-you-may-want-to-disregard-it/
/**
 * @en
 * aabb-frustum intersect, handles most of the false positives correctly.
 * @zh
 * 轴对齐包围盒和锥台相交性检测，正确处理大多数错误情况。
 * @param aabb @zh 轴对齐包围盒 @en The aabb to test
 * @param frustum @zh 锥台 @en The frustum to test
 * @returns @zh 如果没有相交，返回 0 ，否则返回非 0。 @en zero if no intersection, otherwise returns a non-zero value.no intersection
 */
const aabbFrustumAccurate = (function (): (aabb: AABB, frustum: Frustum) => number {
    const tmp = new Array(8);
    let out1 = 0;
    let out2 = 0;
    for (let i = 0; i < tmp.length; i++) {
        tmp[i] = v3();
    }
    return function (aabb: AABB, frustum: Frustum): number {
        const frustumVertices = frustum.vertices;
        const aabbHalfExtents = aabb.halfExtents;
        let result = 0;
        let intersects = false;
        // 1. aabb inside/outside frustum test
        for (let i = 0; i < frustum.planes.length; i++) {
            result = aabbPlane(aabb, frustum.planes[i]);
            // frustum plane normal points to the inside
            if (result === -1) return 0; // completely outside
            else if (result === 1) { intersects = true; }
        }
        if (!intersects) { return 1; } // completely inside
        // in case of false positives
        // 2. frustum inside/outside aabb test
        for (let i = 0; i < frustumVertices.length; i++) {
            vec3Subtract(tmp[i], frustumVertices[i], aabb.center);
        }
        out1 = 0;
        out2 = 0;
        for (let i = 0; i < frustumVertices.length; i++) {
            if (tmp[i].x > aabbHalfExtents.x) { out1++; } else if (tmp[i].x < -aabbHalfExtents.x) { out2++; }
        }
        if (out1 === frustumVertices.length || out2 === frustumVertices.length) { return 0; }
        out1 = 0; out2 = 0;
        for (let i = 0; i < frustumVertices.length; i++) {
            if (tmp[i].y > aabbHalfExtents.y) { out1++; } else if (tmp[i].y < -aabbHalfExtents.y) { out2++; }
        }
        if (out1 === frustumVertices.length || out2 === frustumVertices.length) { return 0; }
        out1 = 0; out2 = 0;
        for (let i = 0; i < frustumVertices.length; i++) {
            if (tmp[i].z > aabbHalfExtents.z) { out1++; } else if (tmp[i].z < -aabbHalfExtents.z) { out2++; }
        }
        if (out1 === frustumVertices.length || out2 === frustumVertices.length) { return 0; }
        return 1;
    };
}());

/**
 * @en
 * Checks whether the OBB contains the point.
 * @zh
 * OBB 和点的相交性检测。
 * @param obb @zh 参与测试的 OBB。 @en The OBB to test.
 * @param point @zh 参与测试的点。 @en The point to test.
 * @returns @zh 是否相交 @en The value indicates if there is an intersection.
 */
const obbPoint = (function (): (obb: OBB, point: Vec3) => boolean {
    const tmp = v3();
    const m3 = new Mat3();
    const lessThan = function (a: Vec3, b: Vec3): boolean { return mathAbs(a.x) < b.x && mathAbs(a.y) < b.y && mathAbs(a.z) < b.z; };
    return function (obb: OBB, point: Vec3): boolean {
        vec3Subtract(tmp, point, obb.center);
        Vec3.transformMat3(tmp, tmp, Mat3.transpose(m3, obb.orientation));
        return lessThan(tmp, obb.halfExtents);
    };
}());

/**
 * @en
 * obb-plane intersect detect.
 * @zh
 * OBB 和平面的相交性检测。
 * @param obb @zh OBB @en The OBB to test
 * @param plane @zh 平面 @en The plane to test
 * @returns @zh 检测结果, 包含为 -1, 不包含为 0, 相交为 1 @en Test result, inside(back) = -1, outside(front) = 0, intersect = 1
 */
const obbPlane = (function (): (obb: OBB, plane: Plane) => number {
    const absDot = function (n: Vec3, x: number, y: number, z: number): number {
        return mathAbs(n.x * x + n.y * y + n.z * z);
    };
    return function (obb: OBB, plane: Plane): number {
        const obbOrientation = obb.orientation;
        const obbHalfExtents = obb.halfExtents;
        const planeN = plane.n;
        const planeD = plane.d;
        // Real-Time Collision Detection, Christer Ericson, p. 163.
        const r = obbHalfExtents.x * absDot(planeN, obbOrientation.m00, obbOrientation.m01, obbOrientation.m02)
            + obbHalfExtents.y * absDot(planeN, obbOrientation.m03, obbOrientation.m04, obbOrientation.m05)
            + obbHalfExtents.z * absDot(planeN, obbOrientation.m06, obbOrientation.m07, obbOrientation.m08);

        const dot = vec3Dot(planeN, obb.center);
        if (dot + r < planeD) { return -1; } else if (dot - r > planeD) { return 0; }
        return 1;
    };
}());

/**
 * @en
 * OBB-frustum intersect, faster but has false positive corner cases.
 * @zh
 * OBB 和锥台相交性检测，速度快，但有错误情况。
 * @param obb @zh OBB @en The OBB to test.
 * @param frustum @zh 锥台 @en The frustum to test.
 * @returns @zh 如果没有相交，返回 0 ，否则返回非 0。 @en zero if no intersection, otherwise returns a non-zero value.
 */
const obbFrustum = function (obb: OBB, frustum: Frustum): number {
    const frustumPlanes = frustum.planes;
    for (let i = 0; i < frustumPlanes.length; i++) {
        // frustum plane normal points to the inside
        if (obbPlane(obb, frustumPlanes[i]) === -1) {
            return 0;
        }
    } // completely outside
    return 1;
};

// https://cesium.com/blog/2017/02/02/tighter-frustum-culling-and-why-you-may-want-to-disregard-it/
/**
 * @en
 * obb-frustum intersect, handles most of the false positives correctly.
 * @zh
 * OBB 和锥台相交性检测，正确处理大多数错误情况。
 * @param obb @zh OBB @en The OBB to test
 * @param frustum @zh 锥台 @en The frustum to test
 * @returns @zh 如果没有相交，返回 0 ，否则返回非 0。 @en zero if no intersection, otherwise returns a non-zero value.no intersection
 */
const obbFrustumAccurate = (function (): (obb: OBB, frustum: Frustum) => number {
    const tmp = new Array<Vec3>(8);
    let dist = 0; let out1 = 0; let out2 = 0;
    for (let i = 0; i < tmp.length; i++) {
        tmp[i] = v3();
    }
    const dot = function (n: Vec3, x: number, y: number, z: number): number {
        return n.x * x + n.y * y + n.z * z;
    };
    return function (obb: OBB, frustum: Frustum): number {
        const obbOrientation = obb.orientation;
        const obbHalfExtents = obb.halfExtents;
        const frustumVertices = frustum.vertices;
        const frustumPlanes = frustum.planes;
        let result = 0;
        let intersects = false;
        // 1. obb inside/outside frustum test
        for (let i = 0; i < frustumPlanes.length; i++) {
            result = obbPlane(obb, frustumPlanes[i]);
            // frustum plane normal points to the inside
            if (result === -1) return 0; // completely outside
            else if (result === 1) { intersects = true; }
        }
        if (!intersects) { return 1; } // completely inside
        // in case of false positives
        // 2. frustum inside/outside obb test
        for (let i = 0; i < frustumVertices.length; i++) {
            vec3Subtract(tmp[i], frustumVertices[i], obb.center);
        }
        out1 = 0, out2 = 0;
        for (let i = 0; i < frustumVertices.length; i++) {
            dist = dot(tmp[i], obbOrientation.m00, obbOrientation.m01, obbOrientation.m02);
            if (dist > obbHalfExtents.x) { out1++; } else if (dist < -obbHalfExtents.x) { out2++; }
        }
        if (out1 === frustumVertices.length || out2 === frustumVertices.length) { return 0; }
        out1 = 0; out2 = 0;
        for (let i = 0; i < frustumVertices.length; i++) {
            dist = dot(tmp[i], obbOrientation.m03, obbOrientation.m04, obbOrientation.m05);
            if (dist > obbHalfExtents.y) { out1++; } else if (dist < -obbHalfExtents.y) { out2++; }
        }
        if (out1 === frustumVertices.length || out2 === frustumVertices.length) { return 0; }
        out1 = 0; out2 = 0;
        for (let i = 0; i < frustumVertices.length; i++) {
            dist = dot(tmp[i], obbOrientation.m06, obbOrientation.m07, obbOrientation.m08);
            if (dist > obbHalfExtents.z) { out1++; } else if (dist < -obbHalfExtents.z) { out2++; }
        }
        if (out1 === frustumVertices.length || out2 === frustumVertices.length) { return 0; }
        return 1;
    };
}());

/**
 * @en
 * obb-obb intersect detect.
 * @zh
 * OBB 和OBB的相交性检测。
 * @param obb1 @zh OBB1 @en Obb 1 to test
 * @param obb2 @zh OBB2 @en Obb 2 to test
 * @returns @zh 如果没有相交，返回 0 ，否则返回非 0。 @en zero if no intersection, otherwise returns a non-zero value.no intersection
 */
const obbWithOBB = (function (): (obb1: OBB, obb2: OBB) => number {
    const test = new Array<Vec3>(15);
    for (let i = 0; i < 15; i++) {
        test[i] = v3();
    }

    const vertices = new Array<Vec3>(8);
    const vertices2 = new Array<Vec3>(8);
    for (let i = 0; i < 8; i++) {
        vertices[i] = v3();
        vertices2[i] = v3();
    }

    return function (obb1: OBB, obb2: OBB): number {
        const obb1Orientation = obb1.orientation;
        const obb2Orientation = obb2.orientation;
        vec3Set(test[0], obb1Orientation.m00, obb1Orientation.m01, obb1Orientation.m02);
        vec3Set(test[1], obb1Orientation.m03, obb1Orientation.m04, obb1Orientation.m05);
        vec3Set(test[2], obb1Orientation.m06, obb1Orientation.m07, obb1Orientation.m08);

        vec3Set(test[3], obb2Orientation.m00, obb2Orientation.m01, obb2Orientation.m02);
        vec3Set(test[4], obb2Orientation.m03, obb2Orientation.m04, obb2Orientation.m05);
        vec3Set(test[5], obb2Orientation.m06, obb2Orientation.m07, obb2Orientation.m08);

        for (let i = 0; i < 3; ++i) { // Fill out rest of axis
            vec3Cross(test[6 + i * 3 + 0], test[i], test[3]);
            vec3Cross(test[6 + i * 3 + 1], test[i], test[4]);
            vec3Cross(test[6 + i * 3 + 2], test[i], test[5]);
        }

        getOBBVertices(obb1.center, obb1.halfExtents, test[0], test[1], test[2], vertices);
        getOBBVertices(obb2.center, obb2.halfExtents, test[3], test[4], test[5], vertices2);

        for (let i = 0; i < 15; ++i) {
            const a = getInterval(vertices, test[i]);
            const b = getInterval(vertices2, test[i]);
            if (b[0] > a[1] || a[0] > b[1]) {
                return 0; // Seperating axis found
            }
        }

        return 1;
    };
}());

/**
 * @en
 * OBB-capsule intersect detect.
 * @zh
 * OBB 和胶囊体的相交性检测。
 * @param obb @zh OBB @en The OBB to test.
 * @param capsule @zh 胶囊体 @en The capsule to test.
 * @returns @zh 如果没有相交，返回 0 ，否则返回非 0。 @en zero if no intersection, otherwise returns a non-zero value.
 */
const obbCapsule = (function (): (obb: OBB, capsule: Capsule) => boolean | 1 | 0 {
    const sphere = new Sphere();
    const start = new Float64Array(3);
    const delta = new Float64Array(3);
    const extent = new Float64Array(3);
    const cuts = new Float64Array(8); // two endpoints and at most six face crossings

    function distanceSquared (t: number): number {
        let sum = 0;
        for (let i = 0; i < 3; ++i) {
            const gap = mathMax(0, mathAbs(start[i] + t * delta[i]) - extent[i]);
            sum += gap * gap;
        }
        return sum;
    }

    return function (obb: OBB, capsule: Capsule): boolean | 1 | 0 {
        const a = capsule.ellipseCenter0;
        const b = capsule.ellipseCenter1;
        if (vec3SquaredDistance(a, b) === 0) {
            sphere.radius = capsule.radius;
            sphere.center.set(a);
            return intersect.sphereOBB(sphere, obb);
        }
        // The capsule overlaps iff its finite spine comes within its radius of the solid box.
        // Transform both into the box basis; the squared gaps to its slabs add in Euclidean space.
        const x = a.x - obb.center.x; const y = a.y - obb.center.y; const z = a.z - obb.center.z;
        const dx = b.x - a.x; const dy = b.y - a.y; const dz = b.z - a.z;
        const m = obb.orientation;
        start[0] = x * m.m00 + y * m.m01 + z * m.m02;
        start[1] = x * m.m03 + y * m.m04 + z * m.m05;
        start[2] = x * m.m06 + y * m.m07 + z * m.m08;
        delta[0] = dx * m.m00 + dy * m.m01 + dz * m.m02;
        delta[1] = dx * m.m03 + dy * m.m04 + dz * m.m05;
        delta[2] = dx * m.m06 + dy * m.m07 + dz * m.m08;
        extent[0] = obb.halfExtents.x; extent[1] = obb.halfExtents.y; extent[2] = obb.halfExtents.z;
        const radius = capsule.radius;
        const r2 = radius * radius;
        cuts[0] = 0;
        let count = 1;
        for (let i = 0; i < 3; ++i) {
            const p = start[i]; const q = p + delta[i]; const e = extent[i];
            if (mathMin(p, q) > e + radius || mathMax(p, q) < -e - radius) return 0;
            if (delta[i] === 0) continue;
            for (let side = -1; side <= 1; side += 2) {
                const t = (side * e - p) / delta[i];
                if (t <= 0 || t >= 1) continue;
                let j = count++;
                while (j > 1 && cuts[j - 1] > t) {
                    cuts[j] = cuts[j - 1];
                    --j;
                }
                cuts[j] = t;
            }
        }
        cuts[count++] = 1;
        // On each interval the active faces are fixed and distance² is quadratic.
        // Evaluate its clamped minimum (constant for parallel motion).
        for (let j = 1; j < count; ++j) {
            const lo = cuts[j - 1]; const hi = cuts[j];
            if (lo === hi) continue;
            const mid = (lo + hi) * 0.5;
            let slope = 0; let curvature = 0;
            for (let i = 0; i < 3; ++i) {
                const p = start[i] + mid * delta[i]; const e = extent[i];
                if (p < -e || p > e) {
                    slope += delta[i] * (start[i] - (p < -e ? -e : e));
                    curvature += delta[i] * delta[i];
                }
            }
            const t = curvature === 0 ? mid : mathMax(lo, mathMin(hi, -slope / curvature));
            if (distanceSquared(t) <= r2) return 1;
        }
        return 0;
    };
}());

/**
 * @en
 * sphere-plane intersect, not necessarily faster than obb-plane,due to the length calculation of the
 * plane normal to factor out the unnomalized plane distance.
 * @zh
 * 球与平面的相交性检测。
 * @param sphere @zh 球 @en The sphere to test
 * @param plane @zh 平面 @en The plane to test
 * @returns @zh 检测结果, 包含为 -1, 不包含为 0, 相交为 1 @en Test result, inside(back) = -1, outside(front) = 0, intersect = 1
 */
const spherePlane = function (sphere: Sphere, plane: Plane): number {
    const dot = vec3Dot(plane.n, sphere.center);
    const r = sphere.radius * plane.n.length();
    if (dot + r < plane.d) { return -1; } else if (dot - r > plane.d) { return 0; }
    return 1;
};

/**
 * @en
 * sphere-frustum intersect, faster but has false positive corner cases.
 * @zh
 * 球和锥台的相交性检测，速度快，但有错误情况。
 * @param sphere @zh 球 @en The sphere to test
 * @param frustum @zh 锥台 @en The frustum to test
 * @returns @zh 如果没有相交，返回 0 ，否则返回非 0。 @en zero if no intersection, otherwise returns a non-zero value.no intersection
 */
const sphereFrustum = function (sphere: Sphere, frustum: Frustum): number {
    const frustumPlanes = frustum.planes;
    for (let i = 0; i < frustumPlanes.length; i++) {
        // frustum plane normal points to the inside
        if (spherePlane(sphere, frustumPlanes[i]) === -1) {
            return 0;
        }
    } // completely outside
    return 1;
};

// https://stackoverflow.com/questions/20912692/view-frustum-culling-corner-cases
/**
 * @en
 * sphere-frustum intersect, handles the false positives correctly.
 * @zh
 * 球和锥台的相交性检测，正确处理大多数错误情况。
 * @param sphere @zh 球 @en The sphere to test
 * @param frustum @zh 锥台 @en The frustum to test
 * @returns @zh 如果没有相交，返回 0 ，否则返回非 0。 @en zero if no intersection, otherwise returns a non-zero value.no intersection
 */
const sphereFrustumAccurate = (function (): (sphere: Sphere, frustum: Frustum) => number {
    const pt = v3();
    const edge = v3();
    const offset = v3();
    // Two four-corner rings and their four connecting edges (Frustum.vertices).
    const edges = [0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7];
    return function (sphere: Sphere, frustum: Frustum): number {
        const c = sphere.center;
        const r2 = sphere.radius * sphere.radius;
        const planes = frustum.planes;
        let outside = 0;
        for (let i = 0; i < 6; ++i) {
            const p = planes[i];
            const signed = vec3Dot(p.n, c) - p.d;
            if (signed >= 0) { continue; }
            if (signed * signed > r2 * Vec3.lengthSqr(p.n)) { return 0; }
            outside |= 1 << i;
        }
        if (!outside) { return 1; }

        // A closest point on a finite convex frustum lies on a face interior,
        // an edge, or a vertex. First try orthogonal projections onto visible faces.
        for (let i = 0; i < 6; ++i) {
            if (!(outside & (1 << i))) { continue; }
            distance.pt_point_plane(pt, c, planes[i]);
            let j = 0;
            for (; j < 6; ++j) {
                if (j !== i && vec3Dot(planes[j].n, pt) < planes[j].d) { break; }
            }
            if (j === 6) { return 1; }
        }

        // Clamping to finite segments also covers both endpoints. No per-query allocations.
        const vertices = frustum.vertices;
        for (let k = 0; k < edges.length; k += 2) {
            const a = vertices[edges[k]];
            vec3Subtract(edge, vertices[edges[k + 1]], a);
            vec3Subtract(offset, c, a);
            const length2 = Vec3.lengthSqr(edge);
            const t = length2 > 0 ? mathMin(1, mathMax(0, vec3Dot(offset, edge) / length2)) : 0;
            vec3ScaleAndAdd(pt, a, edge, t);
            if (vec3SquaredDistance(c, pt) <= r2) { return 1; }
        }
        return 0;
    };
}());

/**
 * @en
 * sphere-sphere intersect detect.
 * @zh
 * 球和球的相交性检测。
 * @param sphere0 @zh 球 0 @en The sphere A to test
 * @param sphere1 @zh 球 1 @en The sphere B to test
 * @returns @zh 是否发生碰撞 @en true or false which indicates if there is an intersection
 */
const sphereWithSphere = function (sphere0: Sphere, sphere1: Sphere): boolean {
    const r = sphere0.radius + sphere1.radius;
    return vec3SquaredDistance(sphere0.center, sphere1.center) < r * r;
};

/**
 * @en
 * sphere-aabb intersect detect.
 * @zh
 * 球和轴对齐包围盒的相交性检测。
 * @param sphere @zh 球 @en The sphere to test
 * @param aabb @zh 轴对齐包围盒 @en The aabb to test
 * @returns @zh 是否发生碰撞 @en true or false which indicates if there is an intersection
 */
const sphereAABB = (function (): (sphere: Sphere, aabb: AABB) => boolean {
    const pt = v3();
    return function (sphere: Sphere, aabb: AABB): boolean {
        const sphereRadius = sphere.radius;
        distance.pt_point_aabb(pt, sphere.center, aabb);
        return vec3SquaredDistance(sphere.center, pt) < sphereRadius * sphereRadius;
    };
}());

/**
 * @en
 * sphere-OBB intersect detect.
 * @zh
 * 球和 OBB 的相交性检测。
 * @param sphere @zh 参与测试的球。 @en The sphere to test.
 * @param obb @zh 参与测试的 OBB。 @en The OBB to test.
 * @returns @zh 是否发生碰撞。 @en true or false which indicates if there is an intersection.
 */
const sphereOBB = (function (): (sphere: Sphere, obb: OBB) => boolean {
    const pt = v3();
    return function (sphere: Sphere, obb: OBB): boolean {
        const sphereRadius = sphere.radius;
        distance.pt_point_obb(pt, sphere.center, obb);
        return vec3SquaredDistance(sphere.center, pt) < sphereRadius * sphereRadius;
    };
}());

/**
 * @en
 * sphere-capsule intersect detect.
 * @zh
 * 球和胶囊体的相交性检测。
 * @param sphere @zh 参与测试的球。 @en The sphere to test.
 * @param capsule @zh 参与测试的胶囊体。 @en The capsule to test.
 * @returns @zh 是否发生碰撞。 @en true or false which indicates if there is an intersection.
 */
const sphereCapsule = (function (): (sphere: Sphere, capsule: Capsule) => boolean {
    const v3_0 = v3();
    const v3_1 = v3();
    return function (sphere: Sphere, capsule: Capsule): boolean {
        const capsuleEllipseCenter0 = capsule.ellipseCenter0;
        const capsuleEllipseCenter1 = capsule.ellipseCenter1;
        const sphereCenter = sphere.center;
        const r = sphere.radius + capsule.radius;
        const squaredR = r * r;
        const h = vec3SquaredDistance(capsuleEllipseCenter0, capsuleEllipseCenter1);
        if (h === 0) {
            return vec3SquaredDistance(sphereCenter, capsule.center) < squaredR;
        } else {
            vec3Subtract(v3_0, sphereCenter, capsuleEllipseCenter0);
            vec3Subtract(v3_1, capsuleEllipseCenter1, capsuleEllipseCenter0);
            const t = vec3Dot(v3_0, v3_1) / h;
            if (t < 0) {
                return vec3SquaredDistance(sphereCenter, capsuleEllipseCenter0) < squaredR;
            } else if (t > 1) {
                return vec3SquaredDistance(sphereCenter, capsuleEllipseCenter1) < squaredR;
            } else {
                vec3ScaleAndAdd(v3_0, capsuleEllipseCenter0, v3_1, t);
                return vec3SquaredDistance(sphereCenter, v3_0) < squaredR;
            }
        }
    };
}());

// http://www.geomalgorithms.com/a07-_distance.html
/**
 * @en
 * capsule-capsule intersect detect.
 * @zh
 * 胶囊体和胶囊体的相交性检测。
 * @param capsuleA @zh 要测试的胶囊体 A。 @en The capsule A to test.
 * @param capsuleB @zh 要测试的胶囊体 B。 @en The capsule B to test.
 * @returns @zh 如果相交，返回 true，否则返回 false。 @en true if there is an intersection, otherwise returns false.
 */
const capsuleWithCapsule = (function (): (capsuleA: Capsule, capsuleB: Capsule) => boolean {
    const v3_0 = v3();
    const v3_1 = v3();
    const v3_2 = v3();
    const v3_3 = v3();
    const v3_4 = v3();
    const v3_5 = v3();
    const pointSphere = new Sphere();
    return function capsuleWithCapsule (capsuleA: Capsule, capsuleB: Capsule): boolean {
        const capsuleAEllipseCenter0 = capsuleA.ellipseCenter0;
        const capsuleAEllipseCenter1 = capsuleA.ellipseCenter1;
        const capsuleBEllipseCenter1 = capsuleB.ellipseCenter1;
        const capsuleBEllipseCenter0 = capsuleB.ellipseCenter0;
        const u = vec3Subtract(v3_0, capsuleAEllipseCenter1, capsuleAEllipseCenter0);
        const v = vec3Subtract(v3_1, capsuleBEllipseCenter1, capsuleBEllipseCenter0);
        const w = vec3Subtract(v3_2, capsuleAEllipseCenter0, capsuleBEllipseCenter0);
        const a = vec3Dot(u, u);         // always >= 0
        const b = vec3Dot(u, v);
        const c = vec3Dot(v, v);         // always >= 0
        // A collapsed center segment represents a sphere, not a parallel line.
        if (a === 0 || c === 0) {
            const point = a === 0 ? capsuleA : capsuleB;
            pointSphere.center.set(point.ellipseCenter0);
            pointSphere.radius = point.radius;
            return sphereCapsule(pointSphere, a === 0 ? capsuleB : capsuleA);
        }
        const d = vec3Dot(u, w);
        const e = vec3Dot(v, w);
        const D = a * c - b * b;        // always >= 0
        let sN: number;
        let sD = D;       // sc = sN / sD, default sD = D >= 0
        let tN: number;
        let tD = D;       // tc = tN / tD, default tD = D >= 0

        // compute the line parameters of the two closest points
        if (D < EPSILON) { // the lines are almost parallel
            sN = 0.0;         // force using point P0 on segment S1
            sD = 1.0;         // to prevent possible division by 0.0 later
            tN = e;
            tD = c;
        } else {                 // get the closest points on the infinite lines
            sN = (b * e - c * d);
            tN = (a * e - b * d);
            if (sN < 0.0) {        // sc < 0 => the s=0 edge is visible
                sN = 0.0;
                tN = e;
                tD = c;
            } else if (sN > sD) {  // sc > 1  => the s=1 edge is visible
                sN = sD;
                tN = e + b;
                tD = c;
            }
        }

        if (tN < 0.0) {            // tc < 0 => the t=0 edge is visible
            tN = 0.0;
            // recompute sc for this edge
            if (-d < 0.0) {
                sN = 0.0;
            } else if (-d > a) {
                sN = sD;
            } else {
                sN = -d;
                sD = a;
            }
        } else if (tN > tD) {      // tc > 1  => the t=1 edge is visible
            tN = tD;
            // recompute sc for this edge
            if ((-d + b) < 0.0) {
                sN = 0;
            } else if ((-d + b) > a) {
                sN = sD;
            } else {
                sN = (-d + b);
                sD = a;
            }
        }
        // finally do the division to get sc and tc
        const sc = (mathAbs(sN) < EPSILON ? 0.0 : sN / sD);
        const tc = (mathAbs(tN) < EPSILON ? 0.0 : tN / tD);

        // get the difference of the two closest points
        const dP = v3_3;
        dP.set(w);
        dP.add(vec3MultiplyScalar(v3_4, u, sc));
        dP.subtract(vec3MultiplyScalar(v3_5, v, tc));
        const radius = capsuleA.radius + capsuleB.radius;
        return dP.lengthSqr() < radius * radius;
    };
}());

/**
 * @en
 * Algorithm of intersect detect for basic geometry.
 * @zh
 * 基础几何的相交性检测算法。
 */
const intersect = {
    raySphere,
    rayAABB,
    rayOBB,
    rayPlane,
    rayTriangle,
    rayCapsule,

    // As these functions depends on upper modules, so move the implementation to misc/intersect.ts.
    // These functions are defined here to keep compatibility, they will be override in misc/intersect.ts.
    raySubMesh: null as unknown as (ray: Ray, submesh: RenderingSubMesh, options?: IRaySubMeshOptions) => number,
    rayMesh: null as unknown as (ray: Ray, mesh: Mesh, options?: IRayMeshOptions) => number,
    rayModel: null as unknown as (r: Ray, model: Model, options?: IRayModelOptions) => number,

    lineSphere,
    lineAABB,
    lineOBB,
    linePlane,
    lineTriangle,

    sphereWithSphere,
    sphereAABB,
    sphereOBB,
    spherePlane,
    sphereFrustum,
    sphereFrustumAccurate,
    sphereCapsule,

    aabbWithAABB,
    aabbWithOBB,
    aabbPlane,
    aabbFrustum,
    aabbFrustumAccurate,

    obbWithOBB,
    obbPlane,
    obbFrustum,
    obbFrustumAccurate,
    obbPoint,
    obbCapsule,
    aabbFrustumCompletelyInside,

    capsuleWithCapsule,

    /**
     * @en Check intersection between two geometries, it accept all basic geometry types in [[geometry]] module.
     * @zh 两个几何体的相交性检测，可填入 [[geometry]] 模块中的基础几何形状。
     * @param g1 @en The first geometry. @zh 第一个几何体。
     * @param g2 @en The second geometry. @zh 第二个几何体。
     * @param outPt @en A 3d point to store the intersection point result, only part of the geometries support this.
     *              @zh 可选，用于保存相交点的输出对象。（注：仅部分形状的检测带有这个返回值）
     */
    resolve (g1: any, g2: any, outPt = null): number {
        const type1 = g1._type;
        const type2 = g2._type;
        const resolver = this[type1 | type2] as (...args: any) => number;
        return type1 < type2 ? resolver(g1, g2, outPt) : resolver(g2, g1, outPt);
    },
};

intersect[ShapeType.SHAPE_RAY | ShapeType.SHAPE_SPHERE] = raySphere;
intersect[ShapeType.SHAPE_RAY | ShapeType.SHAPE_AABB] = rayAABB;
intersect[ShapeType.SHAPE_RAY | ShapeType.SHAPE_OBB] = rayOBB;
intersect[ShapeType.SHAPE_RAY | ShapeType.SHAPE_PLANE] = rayPlane;
intersect[ShapeType.SHAPE_RAY | ShapeType.SHAPE_TRIANGLE] = rayTriangle;
intersect[ShapeType.SHAPE_RAY | ShapeType.SHAPE_CAPSULE] = rayCapsule;

intersect[ShapeType.SHAPE_LINE | ShapeType.SHAPE_SPHERE] = lineSphere;
intersect[ShapeType.SHAPE_LINE | ShapeType.SHAPE_AABB] = lineAABB;
intersect[ShapeType.SHAPE_LINE | ShapeType.SHAPE_OBB] = lineOBB;
intersect[ShapeType.SHAPE_LINE | ShapeType.SHAPE_PLANE] = linePlane;
intersect[ShapeType.SHAPE_LINE | ShapeType.SHAPE_TRIANGLE] = lineTriangle;

intersect[ShapeType.SHAPE_SPHERE] = sphereWithSphere;
intersect[ShapeType.SHAPE_SPHERE | ShapeType.SHAPE_AABB] = sphereAABB;
intersect[ShapeType.SHAPE_SPHERE | ShapeType.SHAPE_OBB] = sphereOBB;
intersect[ShapeType.SHAPE_SPHERE | ShapeType.SHAPE_PLANE] = spherePlane;
intersect[ShapeType.SHAPE_SPHERE | ShapeType.SHAPE_FRUSTUM] = sphereFrustum;
intersect[ShapeType.SHAPE_SPHERE | ShapeType.SHAPE_FRUSTUM_ACCURATE] = sphereFrustumAccurate;
intersect[ShapeType.SHAPE_SPHERE | ShapeType.SHAPE_CAPSULE] = sphereCapsule;

intersect[ShapeType.SHAPE_AABB] = aabbWithAABB;
intersect[ShapeType.SHAPE_AABB | ShapeType.SHAPE_OBB] = aabbWithOBB;
intersect[ShapeType.SHAPE_AABB | ShapeType.SHAPE_PLANE] = aabbPlane;
intersect[ShapeType.SHAPE_AABB | ShapeType.SHAPE_FRUSTUM] = aabbFrustum;
intersect[ShapeType.SHAPE_AABB | ShapeType.SHAPE_FRUSTUM_ACCURATE] = aabbFrustumAccurate;

intersect[ShapeType.SHAPE_OBB] = obbWithOBB;
intersect[ShapeType.SHAPE_OBB | ShapeType.SHAPE_PLANE] = obbPlane;
intersect[ShapeType.SHAPE_OBB | ShapeType.SHAPE_FRUSTUM] = obbFrustum;
intersect[ShapeType.SHAPE_OBB | ShapeType.SHAPE_FRUSTUM_ACCURATE] = obbFrustumAccurate;
intersect[ShapeType.SHAPE_OBB | ShapeType.SHAPE_CAPSULE] = obbCapsule;

intersect[ShapeType.SHAPE_CAPSULE] = capsuleWithCapsule;

export default intersect;
