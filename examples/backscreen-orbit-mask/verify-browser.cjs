const run = require('../../tools/verify/upstream-public-orbit-mesh-host.cjs'),
    assert = require('node:assert/strict'),
    { PNG } = require('pngjs'),
    path = require('node:path');
run('backscreen-orbit-mask', async (page, backend, ctx, out) => {
    await page.waitForFunction(() => !!window.orbit, null, { timeout: 30000 });
    const state = () => page.evaluate(() => window.orbit.state()),
        drain = () => page.evaluate(() => window.orbit.drain()),
        coord = (x, y) => page.evaluate(([x, y]) => window.orbit.client(x, y), [x, y]);
    const region = await page.locator('#stage').boundingBox();
    assert.equal(region.width, 364);
    assert.equal(region.height, 384);
    const photo = async (name) => {
        await drain();
        const bytes = await page.screenshot({
            clip: { x: Math.round(region.x), y: Math.round(region.y), width: 364, height: 384 },
            ...(out ? { path: path.join(out, backend + '-' + name + '.png') } : {}),
        });
        return PNG.sync.read(bytes);
    };
    const px = (png, p) =>
        Array.from(
            png.data.subarray(
                (Math.floor(p.y - region.y) * png.width + Math.floor(p.x - region.x)) * 4,
                (Math.floor(p.y - region.y) * png.width + Math.floor(p.x - region.x)) * 4 + 3,
            ),
        );
    const center = await coord(0, 0),
        east = await coord(90, 0),
        west = await coord(-90, 0),
        south = await coord(0, -90),
        empty = await coord(142, 142),
        north = await coord(0, 90);
    const initial = await photo('ring'),
        bg = px(initial, empty);
    assert.deepEqual(px(initial, center), bg);
    assert.notDeepEqual(px(initial, east), bg);
    assert.notDeepEqual(px(initial, west), bg);
    const click = async (p, hit) => {
        const n = (await state()).hits.length;
        await page.mouse.click(p.x, p.y);
        assert.equal((await state()).hits.length - n, hit ? 2 : 0);
    };
    await click(center, false);
    await click(east, true);
    await page.selectOption('#shape', 'sector');
    await drain();
    const sector = await photo('sector');
    assert.deepEqual(px(sector, south), bg);
    assert.notDeepEqual(px(sector, north), bg);
    await click(south, false);
    await click(north, true);
    await page.selectOption('#shape', 'circle');
    await drain();
    const circle = await photo('disk');
    assert.notDeepEqual(px(circle, center), bg);
    await click(center, true);
    await page.check('#nested');
    await drain();
    const nested = await photo('nested');
    assert.deepEqual(px(nested, east), bg);
    assert.notDeepEqual(px(nested, west), bg);
    await click(east, false);
    await click(west, true);
    const cdp = await ctx.newCDPSession(page);
    const left2 = await coord(-55, 55);
    let startCount = (await state()).hits.length;
    const points = [
        { ...west, id: 2 },
        { ...left2, id: 4 },
    ];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points });
    let started = (await state()).hits.slice(startCount);
    assert.equal(started.filter((e) => e.type === 'touch-start').length, 2);
    await page.evaluate(() => {
        void window.orbit.switchSky();
    });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await drain();
    const after = await state();
    const ending = after.hits.slice(startCount);
    assert.equal(ending.filter((e) => e.type === 'touch-cancel' && e.sky === 0).length, 2);
    assert.equal(ending.filter((e) => e.type === 'touch-end').length, 0);
    assert(after.blocked > 0);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...west, id: 9 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const fresh = await state();
    assert.deepEqual(
        fresh.hits.slice(-2).map((e) => [e.sky, e.type]),
        [
            [1, 'touch-start'],
            [1, 'touch-end'],
        ],
    );
    assert(fresh.native.some((e) => e.type === 'touchend' && e.trusted));
    await photo('dusk');
    await page.click('#reset');
    await drain();
    const reset = await photo('reset');
    assert(initial.data.equals(reset.data), 'reset mismatch');
    assert.equal(initial.width, 364);
    assert.equal(initial.height, 384);
    await page.fill('#seed', '31');
    await page.locator('#seed').press('Tab');
    await drain();
    const changed = await photo('seed31');
    assert(!changed.data.equals(initial.data), 'seed should change the actual image');
    await page.selectOption('#shape', 'sector');
    await page.locator('#sweep').focus();
    await page.locator('#sweep').press('Home');
    await drain();
    const narrow = await photo('sweep30');
    assert.deepEqual(px(narrow, north), bg);
    await click(north, false);
    // Move and scale only the composited CSS box; do not rewrite the native camera or dispatch to a node.
    await page.click('#reset');
    await drain();
    await page.locator('#host').evaluate((el) => {
        el.style.transformOrigin = 'top left';
        el.style.transform = 'translate(43px,17px) scale(0.78)';
    });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const moved = await page.locator('#stage').boundingBox();
    assert(moved.x - region.x > 40 && moved.y - region.y > 15 && moved.width < region.width * 0.8);
    const clip = {
        x: Math.round(moved.x),
        y: Math.round(moved.y),
        width: Math.floor(moved.width),
        height: Math.floor(moved.height),
    };
    const visibly = async (tag) =>
        PNG.sync.read(
            await page.screenshot({
                clip,
                ...(out ? { path: path.join(out, backend + '-moved-' + tag + '.png') } : {}),
            }),
        );
    async function edge(image, x, expectHit, method) {
        const p = await coord(x, 4),
            emptyP = await coord(143, 143);
        const read = (p) => {
            const i = (Math.floor(p.y - clip.y) * image.width + Math.floor(p.x - clip.x)) * 4;
            return [...image.data.subarray(i, i + 3)];
        };
        const actual = read(p),
            background = read(emptyP);
        assert.equal(
            !actual.every((v, i) => v === background[i]),
            expectHit,
            'pixel ' + JSON.stringify({ x, p, actual, background }),
        );
        const pre = (await state()).hits.length;
        if (method === 'mouse') await page.mouse.click(p.x, p.y);
        else await page.touchscreen.tap(p.x, p.y);
        const delta = (await state()).hits.slice(pre);
        assert.deepEqual(
            delta.map((e) => e.type),
            expectHit ? ['touch-start', 'touch-end'] : [],
            'interaction ' + JSON.stringify({ x, p, method, delta }),
        );
        return { x, method, client: p, rgb: actual, background, events: delta.map((e) => e.type) };
    }
    const edgeRows = [];
    const ring = await visibly('ring');
    for (const method of ['mouse', 'touch'])
        for (const x of [-136, -124, 124, 136]) edgeRows.push(await edge(ring, x, Math.abs(x) < 130, method));
    await page.selectOption('#shape', 'sector');
    await drain();
    await page.locator('#sweep').focus();
    await page.locator('#sweep').press('Home');
    await drain();
    const smallSector = await visibly('sector');
    for (const method of ['mouse', 'touch'])
        for (const x of [-124, 124]) edgeRows.push(await edge(smallSector, x, x > 0, method));
    const cleanup = await page.evaluate(() => window.orbit.close());
    return {
        canvas: region,
        ringHole: true,
        sectorAndDisk: true,
        nestedHit: true,
        transformedEdges: { rect: moved, rows: edgeRows },
        oldContacts: ending,
        freshContacts: fresh.hits.slice(-2),
        blocked: after.blocked,
        resetPixels: initial.width * initial.height,
        cleanup,
    };
}).catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
