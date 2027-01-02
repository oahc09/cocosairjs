import { Raycaster } from '../../src/air/spark/spark-api-adapter';
import { Box3, Vector3 } from '../../src/air/spark/spark-math';

test('Spark picking distinguishes a hit at the ray origin from travel along the box face', () => {
    const box = new Box3(new Vector3(-1, -1, -1), new Vector3(1, 1, 1));
    const picker = new Raycaster(new Vector3(1, 0, 0), new Vector3(1, 0, 0));
    const point = new Vector3(99, 99, 99);
    expect(picker.ray.intersectBox(box, point)).toBe(point);
    expect(point.toArray()).toEqual([1, 0, 0]);
    picker.set(new Vector3(1, 0, 0), new Vector3(0, 0, 1));
    expect(picker.ray.intersectBox(box, point)).toBe(point);
    expect(point.toArray()).toEqual([1, 0, 1]);
});
