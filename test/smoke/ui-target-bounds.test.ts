import { Node, UITransform, Vec3, Mat4, Rect } from '../../src';

function nodeWithRect(name: string, x: number, y: number, width: number, height: number): Node {
    const node = new Node(name);
    node.setPosition(x, y, 0);
    node.addComponent(UITransform).setContentSize(width, height);
    return node;
}

function expectRect(actual: Rect, expected: number[]): void {
    for (const [i, value] of [actual.x, actual.y, actual.width, actual.height].entries()) {
        expect(value).toBeCloseTo(expected[i], 5);
    }
}

/** Independent corner oracle using the two published point-space conversion entries. */
function reference(node: Node, target: Node): number[] {
    const local = node.getComponent(UITransform)!;
    const destination = target.getComponent(UITransform)!;
    const corners = [
        [-local.anchorX * local.width, -local.anchorY * local.height],
        [(1 - local.anchorX) * local.width, -local.anchorY * local.height],
        [-local.anchorX * local.width, (1 - local.anchorY) * local.height],
        [(1 - local.anchorX) * local.width, (1 - local.anchorY) * local.height],
    ].map(([x, y]) => destination.convertToNodeSpaceAR(local.convertToWorldSpaceAR(new Vec3(x, y, 0))));
    const xs = corners.map((p) => p.x);
    const ys = corners.map((p) => p.y);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
}

describe('UI bounding rectangles in transformed target coordinate systems', () => {
    test('a translated card is bounded in a rotated overlay coordinate system', () => {
        const card = nodeWithRect('card', 40, 20, 20, 10);
        const overlay = nodeWithRect('overlay', 10, 10, 100, 100);
        overlay.setRotationFromEuler(0, 0, 90);
        expectRect(card.getComponent(UITransform)!.getBoundingBoxTo(overlay.worldMatrix), [5, -40, 10, 20]);
        expectRect(card.getComponent(UITransform)!.getBoundingBoxTo(overlay.worldMatrix), reference(card, overlay));
    });

    test('a direct child of a zero-sized grouping node is bounded in a scaled, rotated target', () => {
        const group = nodeWithRect('group', 10, 3, 0, 0);
        group.setRotationFromEuler(0, 0, 35);
        const child = nodeWithRect('child', 40, 20, 20, 10);
        child.setRotationFromEuler(0, 0, 25);
        child.getComponent(UITransform)!.setAnchorPoint(0.2, 0.8);
        group.addChild(child);
        const overlay = nodeWithRect('overlay', 10, 10, 100, 100);
        overlay.setRotationFromEuler(0, 0, -30);
        overlay.setScale(2, 3, 1);
        expectRect(group.getComponent(UITransform)!.getBoundingBoxTo(overlay.worldMatrix), reference(child, overlay));
    });

    test('identity target and translation-only target retain exact bounds', () => {
        const card = nodeWithRect('card', 40, 20, 20, 10);
        const overlay = nodeWithRect('overlay', 10, 10, 100, 100);
        expectRect(card.getComponent(UITransform)!.getBoundingBoxTo(new Mat4()), [30, 15, 20, 10]);
        expectRect(card.getComponent(UITransform)!.getBoundingBoxTo(overlay.worldMatrix), [20, 5, 20, 10]);
        expectRect(card.getComponent(UITransform)!.getBoundingBoxTo(card.worldMatrix), [-10, -5, 20, 10]);
    });
});
