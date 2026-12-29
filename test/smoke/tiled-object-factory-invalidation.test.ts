import { instantiateTiledObjects, Node } from '../../src';
import { isValid } from '../../src/cocos/core/data/object';
import { UITransform } from '../../src/cocos/2d/framework/ui-transform';
import { TiledMap } from '../../src/cocos/tiledmap/tiled-map';
import { TiledMapAsset } from '../../src/cocos/tiledmap/tiled-map-asset';

function makeAsset(names: readonly string[]) {
    const asset = new TiledMapAsset();
    const markers = names.map((name, i) => `<object id="${i + 1}" name="${name}" class="Marker" x="0" y="0"/>`);
    asset.tmxXmlStr = `<map version="1.10" orientation="orthogonal" width="2" height="2" tilewidth="16" tileheight="16"><objectgroup name="markers">${markers.join('')}</objectgroup></map>`;
    return asset;
}

describe('Tiled marker factory ownership after a callback', () => {
    test.each([
        ['last marker, skipped', ['owned', 'portal'], false],
        ['mid-list marker, skipped', ['owned', 'portal', 'stale'], false],
        ['mid-list marker, returns a node', ['owned', 'portal', 'stale'], true],
    ] as const)('%s', (_label, names, returnNode) => {
        const root = new Node('root');
        root.addComponent(UITransform);
        const map = root.addComponent(TiledMap);
        const oldAsset = makeAsset(names);
        const nextAsset = makeAsset(['skip', 'new-spawn']);
        const owned = new Node('owned');
        const portal = new Node('portal');
        const calls: string[] = [];
        try {
            map.tmxAsset = oldAsset;
            expect(() =>
                instantiateTiledObjects(
                    map,
                    new Map([
                        [
                            'Marker',
                            ({ source }) => {
                                calls.push(source.name);
                                if (source.name === 'owned') return owned;
                                if (source.name === 'portal') map.tmxAsset = nextAsset;
                                return returnNode ? portal : undefined;
                            },
                        ],
                    ]),
                ),
            ).toThrow('TiledMap changed during object instantiation');
            expect(calls).toEqual(['owned', 'portal']);
            expect(owned.parent).toBeNull();
            expect(isValid(owned, true)).toBe(false);
            expect(isValid(portal, true)).toBe(!returnNode);
            expect(map.tmxAsset).toBe(nextAsset);
            // A normal skip still works; a lease from the invalidated attempt cannot block this pass.
            const current = instantiateTiledObjects(
                map,
                new Map([['Marker', ({ source }) => (source.name === 'skip' ? undefined : new Node(source.name))]]),
            );
            expect(current.nodes.map((node) => node.name)).toEqual(['new-spawn']);
            expect(current.nodes[0].parent).toBe(map.getObjectGroup('markers')!.node);
            current.dispose();
        } finally {
            root.destroy();
            oldAsset.destroy();
            nextAsset.destroy();
            if (!returnNode) portal.destroy();
        }
    });
});
