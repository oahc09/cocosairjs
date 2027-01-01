// Actual SDK and supplied project sample in normal software browser. No physical listening claim.
const fs = require('fs'),
    assert = require('node:assert/strict'),
    { createServer } = require('node:http'),
    { chromium } = require('playwright');
const [sdk, sample, output] = process.argv.slice(2);
const js = `
import {createAirApp,Scene,AudioMixer,AudioService,AIR_AUDIO_BUSES} from './sdk.mjs';
const app=await createAirApp({canvas:'#canvas',renderer:'webgl2'}),scene=new Scene('Audio contract');
const mixer=new AudioMixer(),service=new AudioService(scene,{mixer,maxSfxVoices:2});
const r={buses:[...AIR_AUDIO_BUSES]};window.result=r;
mixer.setVolume('master',.8);
for(const name of ['music','sfx','voice','ui','ambient'])mixer.setVolume(name,.5);
r.gains=Object.fromEntries(['music','sfx','voice','ui','ambient'].map(k=>[k,mixer.gain(k)]));
mixer.setMuted('ui',true);r.mutedUi=mixer.gain('ui');r.otherUiControl=mixer.gain('sfx');mixer.setMuted('ui',false);
mixer.fade('ambient',1,2);mixer.advance(1);r.fadeMid=mixer.get('ambient').volume;mixer.advance(1);r.fadeEnd=mixer.get('ambient').volume;
mixer.save(localStorage,'rc-audio-mixer');const restored=new AudioMixer();restored.restore(JSON.parse(localStorage.getItem('rc-audio-mixer')));r.restored=JSON.stringify(restored.snapshot())===JSON.stringify(mixer.snapshot());
const clip=await service.load('sample','/sample.wav');r.duration=clip.getDuration();app.run(scene);
document.querySelector('button').onclick=()=>{
 service.playBgm('sample',true);
 const ui=service.playSound('sample',{bus:'ui',loop:true}),voice=service.playSound('sample',{bus:'voice',loop:true});
 const dropped=service.playSound('sample',{bus:'ambient',loop:true});
 r.activeVoices=service.sfxActive;r.thirdDropped=dropped===null;r.droppedCount=service.sfxDropped;
 ui.stop();const next=service.playSound('sample',{bus:'ambient',loop:true});r.releasedCapacity=!!next&&service.sfxActive===2;
 window.stopVoices=()=>{voice.stop();next.stop();r.afterStop=service.sfxActive};
};
window.pause=()=>{r.beforePause=service.bgmState();service.pauseBgm();r.paused=service.bgmState()};
window.afterPause=()=>{r.pauseAfterDelay=service.bgmState();service.resumeBgm()};
window.finish=()=>{r.resumed=service.bgmState();service.stopBgm();r.stopped=service.bgmState();stopVoices();service.dispose();r.afterDispose=service.sfxActive};
window.ready=true;
`;
const map = {
    '/': [
        '<!doctype html><body><canvas id="canvas" width="64" height="64"></canvas><button>Run audio witness</button><script type="module" src="./demo.mjs"></script>',
        'text/html',
    ],
    '/demo.mjs': [js, 'text/javascript'],
    '/sdk.mjs': [fs.readFileSync(sdk), 'text/javascript'],
    '/sample.wav': [fs.readFileSync(sample), 'audio/wav'],
};
(async () => {
    const server = createServer((req, res) => {
        const f = map[req.url];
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
        const page = await browser.newPage({ viewport: { width: 320, height: 180 } }),
            errors = [];
        await page.route('**/*', (r) => (r.request().url().startsWith(url) ? r.continue() : r.abort()));
        page.on('pageerror', (e) => errors.push(String(e)));
        await page.goto(url);
        await page.waitForFunction(() => window.ready === true);
        await page.getByRole('button', { name: 'Run audio witness' }).click();
        await page.waitForTimeout(90);
        await page.evaluate(() => pause());
        await page.waitForTimeout(130);
        await page.evaluate(() => afterPause());
        await page.waitForTimeout(80);
        await page.evaluate(() => finish());
        const r = await page.evaluate(() => result);
        assert.equal(r.buses.length, 6);
        for (const gain of Object.values(r.gains)) assert(Math.abs(gain - 0.4) < 1e-8);
        assert.equal(r.mutedUi, 0);
        assert.equal(r.otherUiControl, 0.4);
        assert.equal(r.fadeMid, 0.75);
        assert.equal(r.fadeEnd, 1);
        assert(r.restored);
        assert.equal(r.activeVoices, 2);
        assert(r.thirdDropped);
        assert.equal(r.droppedCount, 1);
        assert(r.releasedCapacity);
        assert(r.beforePause.currentTime > 0);
        assert(Math.abs(r.pauseAfterDelay.currentTime - r.paused.currentTime) < 0.04);
        assert(Math.abs(r.resumed.currentTime - r.pauseAfterDelay.currentTime) > 0.02);
        assert.equal(r.stopped.currentTime, 0);
        assert.equal(r.afterStop, 0);
        assert.equal(r.afterDispose, 0);
        assert.deepEqual(errors, []);
        fs.writeFileSync(
            output,
            JSON.stringify(
                {
                    scope: 'Actual SDK normal software browser; controlled mixer fade and measured real audio voice clock; existing supplied sound sample; not physical-device listening.',
                    ...r,
                    errors,
                },
                null,
                2,
            ) + '\n',
            { flag: 'wx' },
        );
    } finally {
        if (browser) await browser.close();
        await new Promise((r) => server.close(r));
    }
})().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
