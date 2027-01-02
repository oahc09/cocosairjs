const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict'),
    { chromium } = require('playwright');
async function main() {
    const sdk = path.resolve(process.env.AIR_SDK_DIR || 'build'),
        dir = path.resolve(__dirname, '../../test/fixtures/gltf-pom-retro'),
        files = fs.readdirSync(dir).filter((n) => n.endsWith('.gltf') || n === 'native.mjs');
    const server = http.createServer((req, res) => {
        const p = new URL(req.url, 'http://localhost').pathname;
        if (p === '/')
            return res
                .writeHead(200, { 'Content-Type': 'text/html' })
                .end('<canvas></canvas><script type="module" src="/fixture/native.mjs"></script>');
        if (p === '/favicon.ico') return res.writeHead(204).end();
        const f =
            p.startsWith('/fixture/') && files.includes(p.slice(9))
                ? path.join(dir, p.slice(9))
                : p.startsWith('/build/')
                  ? path.resolve(sdk, p.slice(7))
                  : null;
        if (
            !f ||
            (!f.startsWith(dir + path.sep) && !f.startsWith(sdk + path.sep)) ||
            !fs.existsSync(f) ||
            !fs.statSync(f).isFile()
        )
            return res.writeHead(404).end();
        res.writeHead(200, {
            'Content-Type': f.endsWith('.wasm')
                ? 'application/wasm'
                : f.endsWith('.gltf')
                  ? 'application/json'
                  : 'application/javascript',
        });
        fs.createReadStream(f).pipe(res);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const uri = 'http://127.0.0.1:' + server.address().port;
    let browser;
    try {
        browser = await chromium.launch({
            executablePath: process.env.CHROME_BIN,
            headless: true,
            args: [
                '--no-sandbox',
                '--use-angle=swiftshader',
                '--enable-unsafe-swiftshader',
                '--ignore-gpu-blocklist',
                '--use-webgpu-adapter=swiftshader',
                '--use-vulkan=swiftshader',
                '--enable-features=Vulkan',
                '--disable-vulkan-surface',
                '--enable-unsafe-webgpu',
            ],
        });
        const rows = [];
        const sourceBinding = require('../build/source-binding.cjs').verifySourceBinding(
            path.resolve(__dirname, '../..'),
            path.join(sdk, 'cocosair.module.js'),
        );
        if (!sourceBinding.matches) throw Error(JSON.stringify(sourceBinding));
        for (const backend of ['webgl2', 'webgpu']) {
            const page = await browser.newPage();
            const errors = [],
                external = [];
            page.on('console', m => { if (m.type()==='error'||m.type()==='warning') console.error(backend,m.type(),m.text().slice(0,500)); });
            page.on('pageerror', (err) => {
                errors.push(err.message);
                void page.evaluate((msg) => (window.pomRetroError = msg), err.message).catch(() => {});
            });
            await page.route('**/*', (r) => {
                if (
                    r
                        .request()
                        .url()
                        .startsWith(uri + '/')
                )
                    return r.continue();
                external.push(r.request().url());
                return r.abort();
            });
            await page.goto(uri + '/?backend=' + backend + (process.env.AIR_ARTIFACT_DIR ? '&capture=1' : '') + (process.env.AIR_TEST_LIGHTS==='1'?'&lighting=1':process.env.AIR_TEST_LIGHTS==='ior'?'&ior=1':''));
            await page.waitForFunction(() => !!window.pomRetroReceipt || !!window.pomRetroError, undefined, {
                timeout: 180000,
            });
            const row = await page.evaluate(() => ({ receipt: window.pomRetroReceipt, error: window.pomRetroError }));
            if(process.env.AIR_ARTIFACT_DIR){
                const shots=await page.evaluate(()=>window.nativeShots??{});
                fs.mkdirSync(process.env.AIR_ARTIFACT_DIR,{recursive:true});
                for(const [name,png] of Object.entries(shots)) fs.writeFileSync(path.join(process.env.AIR_ARTIFACT_DIR,backend+'-'+name+'.png'),Buffer.from(png.split(',')[1],'base64'));
            }
            rows.push({ ...row, errors, external });
            await page.close();
        }
        console.log(
            JSON.stringify(
                {
                    chromium: browser.version(),
                    sdkSha256: crypto
                        .createHash('sha256')
                        .update(fs.readFileSync(path.join(sdk, 'cocosair.module.js')))
                        .digest('hex'),
                    sourceBinding,
                    rows,
                },
                null,
                2,
            ),
        );
        for (const r of rows) {
            assert(!r.error, r.error);
            assert.deepEqual(r.errors, []);
            assert.deepEqual(r.external, []);
            const rows=r.receipt.rows,find=n=>rows.find(v=>v.name===n);
            if(process.env.AIR_TEST_LIGHTS==='ior'){
                assert.equal(rows.length,8);
                for(const row of rows)assert(row.raw.every(Number.isFinite)&&row.lit.every(Number.isFinite),JSON.stringify(row));
                assert.deepEqual(find('point-default-ior').raw,find('point-ior15').raw);
                if(process.env.AIR_EXPECT_RED==='1'){
                    assert.deepEqual(find('point-ior15').raw,find('point-ior20').raw,'IOR is incorrectly ignored in additive light');
                    assert(find('direct-ior20').raw[0]>find('direct-ior15').raw[0]*1.5,'directional control actually responds to IOR');
                }else{
                    assert(find('point-ior20').raw[0]>find('point-ior15').raw[0]*1.5,'additive light must respond to IOR');
                    assert(Math.abs(find('point-ior20').raw[0]-find('direct-ior20').raw[0])<.002,'same-state normal directional and point raw specular match');
                    assert(Math.abs(find('point-ior20-two').raw[0]-find('point-ior20').raw[0]-find('point-ior20-oblique').raw[0])<.003,'each light evaluates same unchanged IOR');
                    const forward=find('point-ior20-two').raw,reverse=find('point-ior20-reversed').raw;
                    // Each additive light may write separately into the native RGBA16F target.
                    // Require equal light count and a mathematically bounded one-half-float-ULP order difference.
                    const ulp=x=>2**(Math.floor(Math.log2(Math.max(x,2**-14)))-10);
                    const a=find('point-ior20').raw[0], b=find('point-ior20-oblique').raw[0], sum=a+b, step=ulp(sum);
                    const halfOrdinal=x=>{const q=x/step,i=Math.floor(q),f=q-i;return f<.5?i:f>.5?i+1:i%2===0?i:i+1;};
                    // The first light has already rounded into the attachment; uncertainty in the
                    // second measured single-light reference is at most half of its own ULP.
                    const interval=(first,second)=>[halfOrdinal(first+second-ulp(second)/2),halfOrdinal(first+second+ulp(second)/2)];
                    const forwardOrd=forward[0]/step,reverseOrd=reverse[0]/step;
                    const fBounds=interval(a,b),rBounds=interval(b,a);
                    assert(Number.isInteger(forwardOrd)&&forwardOrd>=fBounds[0]&&forwardOrd<=fBounds[1],JSON.stringify({forwardOrd,fBounds}));
                    assert(Number.isInteger(reverseOrd)&&reverseOrd>=rBounds[0]&&reverseOrd<=rBounds[1],JSON.stringify({reverseOrd,rBounds}));
                    assert.deepEqual(forward.slice(1),reverse.slice(1));assert(Math.abs(forward[0]-reverse[0])<=step, 'light order exceeds native half-float accumulation rounding');
                    assert(find('point-ior20').lit[0]>find('point-ior15').lit[0]*1.1,'actual unclipped point-light pixel responds to IOR');
                }
                continue;
            }
            if(process.env.AIR_TEST_LIGHTS==='1'){
                assert.equal(rows.length,6);
                for(const row of rows){
                    assert(row.lit.every(Number.isFinite),JSON.stringify(row));
                    if(row.points){assert(Math.abs(row.raw[0]-row.oracle.brdf)/Math.max(row.oracle.brdf,1e-5)<.025,JSON.stringify(row));assert(Math.abs(row.raw[2]-row.oracle.count)<.003,JSON.stringify(row));}
                    else {for(let i=0;i<3;i++)assert(Math.abs(row.raw[i]-row.oracle.env[i])<.015,JSON.stringify(row));assert(Math.abs(row.raw[3]-row.oracle.w)<.002,JSON.stringify(row));}
                }
                assert.deepEqual(find('point-two').raw,find('point-reversed').raw);
                continue;
            }
            assert.equal(rows.length,18);
            assert.deepEqual(find('pom-no-extension').lit,find('pom-disabled').lit,'POM scale 0 preserves baseline');
            assert.deepEqual(find('retro-no-extension').lit,find('retro-default').lit,'retro 0 preserves baseline');
            for(const row of rows) {
              assert(row.lit.every(Number.isFinite) && row.lit[3]>0, JSON.stringify(row));
              if(row.kind==='pom'&&row.scale>0) {
                assert(row.trace.every(Number.isFinite),JSON.stringify(row));
                assert(Math.hypot(row.trace[0]-row.oracle.uv[0],row.trace[1]-row.oracle.uv[1],row.trace[2]-row.oracle.depth)<.008,JSON.stringify(row));
                assert(Math.abs(row.color[0]-row.oracle.color)<.012,JSON.stringify(row));
                assert(Math.abs(row.trace[3]-row.color[3])<.001,JSON.stringify(row));
              }
              if(row.kind==='retro'&&row.factor>0) {
                assert(Math.abs(row.raw[1]-row.oracle.w)<.002,JSON.stringify(row));
                assert(Math.abs(row.raw[0]-row.oracle.brdf)/Math.max(row.oracle.brdf,1e-5)<.025,JSON.stringify(row));
              }
            }
            assert(find('retro-aligned').raw[0]>find('retro-mirror').raw[0]*8);
            if(process.env.AIR_ARTIFACT_DIR){assert(find('pom-no-extension').covered>500);assert.equal(find('pom-oblique').covered,find('pom-no-extension').covered);assert.equal(find('pom-ramp').covered,find('pom-no-extension').covered);}

        }
    } finally {
        await browser?.close();
        await new Promise((r) => server.close(r));
    }
}
main().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
