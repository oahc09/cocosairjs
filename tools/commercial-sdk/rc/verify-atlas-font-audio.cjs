// Actual SDK loaders, small original technical bitmap fixtures, existing user-project sound asset.
const fs = require('node:fs'),
    path = require('node:path'),
    assert = require('node:assert/strict'),
    { createHash } = require('node:crypto'),
    { deflateSync } = require('node:zlib'),
    { createServer } = require('node:http'),
    { chromium } = require('playwright');
const [sdk, sound, output] = process.argv.slice(2);
const sha = (b) => createHash('sha256').update(b).digest('hex');
function crc(bytes) {
    let c = 0xffffffff;
    for (const b of bytes) {
        c ^= b;
        for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
    return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, b) {
    const h = Buffer.alloc(8),
        t = Buffer.alloc(4);
    h.writeUInt32BE(b.length);
    h.write(type, 4);
    t.writeUInt32BE(crc(Buffer.concat([Buffer.from(type), b])));
    return Buffer.concat([h, b, t]);
}
function png(w, h, pixel) {
    const head = Buffer.alloc(13);
    head.writeUInt32BE(w);
    head.writeUInt32BE(h, 4);
    head[8] = 8;
    head[9] = 6;
    const b = Buffer.alloc(h * (w * 4 + 1));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) b.set(pixel(x, y), y * (w * 4 + 1) + 1 + x * 4);
    return Buffer.concat([
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk('IHDR', head),
        chunk('IDAT', deflateSync(b)),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}
const glyphs = [
    '011110',
    '110011',
    '110011',
    '111111',
    '110011',
    '110011',
    '110011',
    '000000',
    '111110',
    '110011',
    '110011',
    '111110',
    '110011',
    '110011',
    '111110',
    '000000',
];
const atlas = png(32, 16, (x, y) => (x < 16 ? [255, 30, 30, 255] : [25, 235, 45, 255]));
const font = png(16, 8, (x, y) => [255, 255, 255, glyphs[y + (x >= 8 ? 8 : 0)]?.[(x % 8) - 1] === '1' ? 255 : 0]);
const atlasText =
    'atlas.png\nsize: 32,16\nformat: RGBA8888\nfilter: Nearest,Nearest\nrepeat: none\nleft\n  rotate: false\n  xy: 0,0\n  size: 16,16\n  orig: 16,16\n  offset: 0,0\n  index: -1\nright\n  rotate: false\n  xy: 16,0\n  size: 16,16\n  orig: 16,16\n  offset: 0,0\n  index: -1\n';
const fnt =
    'info face="Original Technical Glyphs" size=8 bold=0 italic=0 unicode=1 stretchH=100 smooth=0 aa=1 padding=0,0,0,0 spacing=0,0\ncommon lineHeight=8 base=7 scaleW=16 scaleH=8 pages=1 packed=0\npage id=0 file="font.png"\nchars count=2\nchar id=65 x=0 y=0 width=8 height=8 xoffset=0 yoffset=0 xadvance=9 page=0 chnl=0\nchar id=66 x=8 y=0 width=8 height=8 xoffset=0 yoffset=0 xadvance=9 page=0 chnl=0\n';
const js = `
import {createAirApp,Scene,createUICanvas,spriteNode,labelNode,Sprite,Label,Color,AssetBank,loadAtlas,loadBitmapFont,AudioService} from './sdk.mjs';
const result={};window.result=result;
const app=await createAirApp({canvas:'#canvas',renderer:'webgl2',pixelRatioCap:1,designResolution:{width:400,height:200,policy:2}});
const scene=new Scene('Asset format witness'),ui=createUICanvas(scene,'UI',{designWidth:400,designHeight:200});
const bank=new AssetBank();
const a=await loadAtlas('/atlas.atlas',{bank});const f=await loadBitmapFont('/font.fnt',{bank});
for(const [name,x] of [['left',-90],['right',90]]){
 const n=spriteNode(ui,name,{size:[80,80],position:[x,45]});const s=n.getComponent(Sprite);const frame=a.getFrame(name);
 if(!frame)throw Error('atlas frame missing');s.spriteFrame=frame;
 const r=frame.rect;result[name]={rect:[r.x,r.y,r.width,r.height]};
}
const label=labelNode(ui,'AB','Glyph witness',{boxSize:[320,70],fontSize:48,position:[0,-48],color:new Color(255,255,255,255)}).getComponent(Label);
label.font=f.font;label.fontSize=48;label.lineHeight=48;
result.atlasTexture=[a.textures[0].width,a.textures[0].height];result.fontName=f.font.name;
async function reject(fn){try{await fn();return null}catch(e){return {code:e.code??null,message:String(e.message||e)}}}
result.invalidAtlas=await reject(()=>loadAtlas('/bad.atlas',{bank}));
result.invalidFont=await reject(()=>loadBitmapFont('/bad.fnt',{bank}));
const audio=new AudioService(scene,{maxSfxVoices:2});
const clip=await audio.load('valid','/card.wav');result.audioDuration=clip.getDuration();
result.invalidAudio=await reject(()=>audio.load('bad','/bad.wav'));
window.playWitness=()=>{audio.playSfx('valid');result.activeOnPlay=audio.sfxActive;};
window.finishWitness=()=>{result.activeAtEnd=audio.sfxActive;audio.dispose();};
document.querySelector('button').onclick=window.playWitness;
app.run(scene);
window.ready=true;
`;
const html =
    '<!doctype html><html><body style="margin:0;background:#141a25"><canvas id="canvas" width="400" height="200" style="width:400px;height:200px;display:block"></canvas><button>Play sample</button><script type="module" src="./demo.mjs"></script></body></html>';
const files = new Map([
    ['/', [html, 'text/html']],
    ['/demo.mjs', [js, 'text/javascript']],
    ['/sdk.mjs', [fs.readFileSync(sdk), 'text/javascript']],
    ['/atlas.png', [atlas, 'image/png']],
    ['/font.png', [font, 'image/png']],
    ['/atlas.atlas', [atlasText, 'text/plain']],
    ['/font.fnt', [fnt, 'text/plain']],
    ['/bad.atlas', [atlasText.replace('size: 16,16', 'size: 999,999'), 'text/plain']],
    ['/bad.fnt', [fnt.replace('pages=1', 'pages=2'), 'text/plain']],
    ['/card.wav', [fs.readFileSync(sound), 'audio/wav']],
    ['/bad.wav', [Buffer.from('not audio'), 'audio/wav']],
]);
(async () => {
    fs.mkdirSync(output);
    const emitted = path.join(output, 'authored-inputs');
    fs.mkdirSync(emitted);
    for (const name of ['atlas.png', 'font.png', 'atlas.atlas', 'font.fnt'])
        fs.writeFileSync(path.join(emitted, name), files.get('/' + name)[0], { flag: 'wx' });
    const server = createServer((req, res) => {
        const f = files.get(req.url);
        if (!f) {
            res.writeHead(404);
            res.end();
            return;
        }
        res.setHeader('Content-Type', f[1]);
        res.end(f[0]);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    let browser;
    try {
        const url = 'http://127.0.0.1:' + server.address().port + '/';
        browser = await chromium.launch({
            executablePath: process.env.CHROME,
            chromiumSandbox: true,
            args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
        });
        const p = await browser.newPage({ viewport: { width: 400, height: 240 } }),
            errors = [];
        await p.route('**/*', (r) => (r.request().url().startsWith(url) ? r.continue() : r.abort()));
        p.on('pageerror', (e) => {
            errors.push(String(e));
            console.error('PAGE', e.message);
        });
        await p.goto(url);
        await p.waitForFunction(() => window.ready === true, null, { timeout: 45000 });
        await p.getByRole('button', { name: 'Play sample' }).click();
        await p.waitForTimeout(900);
        await p.evaluate(() => finishWitness());
        const result = await p.evaluate(() => window.result);
        assert.deepEqual(result.left.rect, [0, 0, 16, 16]);
        assert.deepEqual(result.right.rect, [16, 0, 16, 16]);
        assert.deepEqual(result.atlasTexture, [32, 16]);
        assert(result.invalidAtlas && result.invalidFont && result.invalidAudio);
        assert(result.audioDuration > 0);
        assert(result.activeOnPlay > 0);
        assert.equal(result.activeAtEnd, 0);
        assert.equal(errors.length, 0);
        await p.screenshot({ path: path.join(output, 'render.png') });
        result.inputs = {
            atlasPng: atlas.length,
            fontPng: font.length,
            atlasText: Buffer.byteLength(atlasText),
            fontText: Buffer.byteLength(fnt),
            audioBytes: files.get('/card.wav')[0].length,
            sdkSHA256: sha(files.get('/sdk.mjs')[0]),
            audioSHA256: sha(files.get('/card.wav')[0]),
        };
        fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    } finally {
        if (browser) await browser.close();
        await new Promise((r) => server.close(r));
    }
})().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
