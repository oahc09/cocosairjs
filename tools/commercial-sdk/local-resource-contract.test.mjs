import test from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,mkdirSync,writeFileSync,symlinkSync,rmSync} from 'node:fs';import os from 'node:os';import path from 'node:path';
import {digest,mountAssets,parseRequestTarget,resourceResponse,validateAssetId} from './local-resource-contract.mjs';
function fixture(t){const root=mkdtempSync(path.join(os.tmpdir(),'air-res-'));t.after(()=>rmSync(root,{recursive:true,force:true}));mkdirSync(path.join(root,'assets'));const b=Buffer.from('export default 42');writeFileSync(path.join(root,'assets','main.mjs'),b);writeFileSync(path.join(root,'private.txt'),'not an asset');return {root,b,records:[{id:'assets/main.mjs',size:b.length,sha256:digest(b)}]};}
test('canonical target rejects traversal, encoded separator, absolute URLs, query, controls and Windows devices',()=>{
 for(const s of ['/../private.txt','/assets/./main.mjs','/assets/%2e%2e/private.txt','/assets%2fmain.mjs','/%252e','//evil.test/main.mjs','https://evil.test/main.mjs','/assets\\main.mjs','/assets/main.mjs?remote=1','/assets/main.mjs#frag','/assets/a\0.js','/con.js','/aux','/com1.js','/foo./bar.js','/assets//main.mjs'])assert.equal(parseRequestTarget(s),null,s);
 assert.equal(parseRequestTarget('/assets/main.mjs'),'assets/main.mjs');assert.equal(validateAssetId('assets/main.mjs'),true);
});
test('mount accepts exact manifest, refuses wrong hash, size, unsupported case alias and symlink',t=>{
 const {root,b,records}=fixture(t);assert.equal(mountAssets(root,records).count,1);
 assert.throws(()=>mountAssets(root,[{...records[0],sha256:'0'.repeat(64)}]),/digest/);
 assert.throws(()=>mountAssets(root,[{...records[0],size:b.length+1}]),/size/);
 assert.throws(()=>mountAssets(root,[...records,{...records[0],id:'ASSETS/main.mjs'}]),/duplicate/);
 symlinkSync(path.join(root,'private.txt'),path.join(root,'assets','link.mjs'));
 assert.throws(()=>mountAssets(root,[{...records[0],id:'assets/link.mjs'}]),/regular/);
 assert.throws(()=>mountAssets(root,records,{maxTotal:1}),/size/);
});
test('mounted copy remains immutable after caller mutation and disk replacement',t=>{
 const {root,b,records}=fixture(t),m=mountAssets(root,records);m.get('/assets/main.mjs').bytes.fill(0);writeFileSync(path.join(root,'assets/main.mjs'),'tampered');assert.deepEqual(m.get('/assets/main.mjs').bytes,b);assert.equal(m.get('/private.txt'),null);
});
test('resource requests deny wrong origin, host, unlisted method/path and serve true HEAD',t=>{
 const {root,b,records}=fixture(t),m=mountAssets(root,records);const q={method:'GET',target:'/assets/main.mjs',host:'127.0.0.1:4556',allowedHost:'127.0.0.1:4556'};
 assert.deepEqual(resourceResponse(m,q).body,b);assert.equal(resourceResponse(m,{...q,method:'HEAD'}).body.length,0);assert.equal(resourceResponse(m,{...q,method:'POST'}).status,405);
 for(const override of [{host:'evil.test'},{origin:'https://evil.test'},{fetchSite:'cross-site'}])assert.equal(resourceResponse(m,{...q,...override}).status,403);
 assert.equal(resourceResponse(m,{...q,target:'/private.txt'}).status,404);assert.equal(resourceResponse(m,{...q,target:'/../private.txt'}).status,400);
});
