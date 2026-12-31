const fs = require('node:fs'),
    path = require('node:path'),
    http = require('node:http'),
    crypto = require('node:crypto'),
    assert = require('node:assert/strict'),
    { chromium } = require('playwright');
async function main() {
    const sdk = path.resolve(process.env.AIR_SDK_DIR || 'build'),
        dir = path.resolve(__dirname, '../../test/fixtures/voxel-probe-runtime'),
        files = fs.readdirSync(dir).filter((n) => n.endsWith('.gltf') || n === 'probe.mjs');
    const server = http.createServer((req, res) => {
        const p = new URL(req.url, 'http://localhost').pathname;
        if (p === '/')
            return res
                .writeHead(200, { 'Content-Type': 'text/html' })
                .end('<canvas></canvas><script type="module" src="/fixture/probe.mjs"></script>');
        if(p==='/fixture/plane.gltf')return res.writeHead(200,{'Content-Type':'application/json'}).end(fs.readFileSync(path.resolve(dir,'../gltf-pom-retro/plane.gltf')));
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
        for (const backend of ['webgpu']) {
            const page = await browser.newPage();
            const errors = [],
                external = [];
            page.on('console', m => { if (m.type()==='error'||m.type()==='warning') console.error(backend,m.type(),m.text().slice(0,500)); });
            page.on('pageerror', (err) => {
                errors.push(err.message);
                void page.evaluate((msg) => (window.voxelError = msg), err.message).catch(() => {});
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
            await page.waitForFunction(() => !!window.voxelReceipt || !!window.voxelError, undefined, {
                timeout: 180000,
            });
            const row = await page.evaluate(() => ({ receipt: window.voxelReceipt, error: window.voxelError }));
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
            const oracle=require('./upstream-voxel-probe-reference.cjs'),SH=require('./upstream-probe-sh-reference.js');
            const d=Array.from({length:128},(_,i)=>{const z=1-2*(i+.5)/128,rr=Math.sqrt(1-z*z),a=i*Math.PI*(3-Math.sqrt(5));return Array.from(Float32Array.of(rr*Math.cos(a),rr*Math.sin(a),z));});
            assert.deepEqual(r.receipt.errors,[]);
            assert.equal(rows.length,5);
            for(const name of ['open','black','red-wall']){
              const row=find(name),closed=name!=='open',solid=new Uint8Array(27),rad=new Float32Array(81);
              if(closed)for(let i=0;i<27;i++)if(i!==13){solid[i]=1;rad.set(name==='red-wall'?[.8,.15,.05]:[0,0,0],i*3);}
              const grid=oracle.gridData([3,3,3],solid,rad),probes=closed?[[1.5,1.5,1.5]]:[[.5,1.5,1.5],[1.5,1.5,1.5]],coeff=[];
              for(const p of probes){const c=Array.from({length:9},()=>[0,0,0,0]);for(const q of d){const hit=oracle.trace(grid,p,q),v=hit<0?[.2,.4,.6]:Array.from(rad.slice(hit*3,hit*3+3)),basis=SH.basis(q);for(let k=0;k<9;k++)for(let x=0;x<3;x++)c[k][x]+=v[x]*basis[k]*4*Math.PI/d.length;}coeff.push(c);}
              let max=0;for(let j=0;j<coeff.length;j++)for(let k=0;k<9;k++)for(let c=0;c<4;c++)max=Math.max(max,Math.abs(row.atlas[j*64+k*4+c]-coeff[j][k][c]));
              assert(max<=1e-4,JSON.stringify({name,max}));
              const irradiance=coeff.map(c=>SH.evaluate(SH.convolveCosine(c.map(x=>x.slice(0,3))),[0,0,1]).map(x=>x/Math.PI)),want=irradiance[0].map((x,i)=>closed?x:(x+irradiance[1][i])/2);
              assert(row.sh.slice(0,3).every((x,i)=>Math.abs(x-want[i])<.002),JSON.stringify({name,sh:row.sh,want}));
              console.error('oracle',name,'packedMax',max,'irradiance',want,'actual',row.sh.slice(0,3));
            }
            const o=find('open'),cancel=find('cancel'),black=find('black'),red=find('red-wall'),end=find('dispose');
            for(const row of [o.attached,o.before,o.partial,cancel.invalidated,black.oldInvisible,red.oldInvisible,end.afterDetach])assert.deepEqual(row,o.original,'unpublished or detached GI must not alter pixels');
            assert(o.lit[2]>o.lit[0]&&o.lit[2]>.05,'actual lit sky color');assert.deepEqual(black.lit,o.original);
            assert(red.lit[0]>red.lit[1]*1.5&&red.lit[0]>.1,'actual colored-wall diffuse');
            assert(o.assetRejected);assert(o.ready.ready&&!o.step.ready&&cancel.canceled&&!cancel.oldStillBound&&!cancel.ready&&!cancel.visible);
            assert(end.disposed.disposed&&!end.visible&&!end.oldBound);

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
