import {
    createAirGameManifest, createAirI18n, AssetBank, ImageAsset, JsonAsset,
    createUICanvas, spriteNode, Sprite, SpriteFrame, Texture2D, Rect, Camera,
    director, createStepClock,
} from 'cocosair';

// Actual developer API call from the sandboxed secure custom-protocol renderer.
// AssetBank performs another read of the same immutable host snapshot; there is
// no mutable remote response and no blob/data URL CSP bypass.
export async function runR11AssetWitness() {
    if (!isSecureContext || location.origin !== 'airapp://game' || !crypto.subtle) {
        throw Error('R11 secure application origin or WebCrypto unavailable');
    }
    const fetchBytes = async (url) => {
        const response = await fetch(url);
        if (!response.ok) throw Error('HTTP ' + response.status);
        return new Uint8Array(await response.arrayBuffer());
    };
    const manifest = createAirGameManifest(JSON.parse(new TextDecoder().decode(await fetchBytes('/r11-assets/game-manifest.json'))));
    const i18n = createAirI18n({
        fallbackLocale: 'en', locale: 'zh-Hans-CN',
        catalogs: {en: {play:'Play', items:{one:'{count} item',other:'{count} items'}}, zh: {play:'开始'}},
    });
    const before = i18n.t('play');
    const fallback = i18n.t('items',{count:2});
    i18n.setLocale('en-US');
    const after = i18n.t('play');
    const bank = new AssetBank();
    let texture, frame, ui, sprite, clock;
    const paths = [];
    const errorOf = async callback => {try {await callback();return 'UNEXPECTED_PASS';} catch(e){return e.code || String(e);}};
    try {
        const order=manifest.order(['level']).map(a=>a.id);
        const verified = new Map();
        for(const a of manifest.order(['level'])) {
            const url = new URL(a.path, location.href).href;
            verified.set(a.id, await manifest.verify(a.id,await fetchBytes(url)));
            paths.push(url);
        }
        const original = verified.get('image');
        const damaged = original.slice();damaged[damaged.length-1]^=1;
        const corrupt=await errorOf(()=>manifest.verify('image',damaged));
        const missing=await errorOf(()=>fetchBytes('/r11-assets/missing.png'));
        const decoded = await bank.load(paths[0],{ext:'png'});
        const json = await bank.load(paths[1],{ext:'json'});
        const invalid = manifest.get('invalid'), invalidURL = new URL(invalid.path,location.href).href;
        await manifest.verify('invalid',await fetchBytes(invalidURL));
        const invalidDecode=await errorOf(()=>bank.load(invalidURL,{ext:'png'}));
        const result = {
            secure:isSecureContext,origin:location.origin,crypto:typeof crypto.subtle.digest,order,
            i18n:[before,fallback,after],
            image:{native:decoded instanceof ImageAsset,width:decoded.width,height:decoded.height,ref:decoded.refCount},
            json:{native:json instanceof JsonAsset,level:json.json.level},
            corrupt,missing,invalidDecode,bankSize:bank.size,
            cacheKey:manifest.cacheKey('image'),
        };
        // Render the actual decoded ImageAsset on an original engine Sprite in
        // the running scene (no DOM substitute) and sample its 16 texel centers.
        const canvas=document.getElementById('GameCanvas'), gl=canvas.getContext('webgl2');
        ui=createUICanvas(director.getScene(),'R11ImageUI',{designWidth:978,designHeight:846});
        for(const child of ui.children) {const camera=child.getComponent(Camera);if(camera)camera.priority=100;}
        const node=spriteNode(ui,'VerifiedImage',{size:[320,320]});sprite=node.getComponent(Sprite);
        texture=new Texture2D();texture.setFilters(Texture2D.Filter.NEAREST,Texture2D.Filter.NEAREST);texture.image=decoded;
        frame=new SpriteFrame();frame.texture=texture;frame.rect=new Rect(0,0,texture.width,texture.height);sprite.spriteFrame=frame;
        clock=createStepClock();clock.begin();await clock.step();
        const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
        const sample=(dx,dy)=>{const a=new Uint8Array(4);gl.readPixels(Math.floor(w/2+dx*w/978),h-1-Math.floor(h/2+dy*h/846),1,1,gl.RGBA,gl.UNSIGNED_BYTE,a);return [...a];};
        result.pixels=[-120,-40,40,120].flatMap(y=>[-120,-40,40,120].map(x=>sample(x,y)));
        result.glError=gl.getError();
        sprite.spriteFrame=null;frame.destroy();frame=null;texture.destroy();texture=null;ui.destroy();ui=null;await clock.step();clock.end();clock=null;
        bank.releaseAll();result.cleanup={size:bank.size,inFlight:bank.inFlightCount};
        return result;
    } finally {
        if(sprite&&frame)sprite.spriteFrame=null;
        frame?.destroy();texture?.destroy();ui?.destroy();clock?.end();
        bank.releaseAll();
    }
}
