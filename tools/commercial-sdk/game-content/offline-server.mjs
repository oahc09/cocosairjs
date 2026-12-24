import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {mountAssets,resourceResponse} from '../game-host/local-resource-contract.mjs';
export function createInstalledGameServer(root){
 const mount=mountAssets(path.join(root,'resources'),JSON.parse(fs.readFileSync(path.join(root,'manifest.json'),'utf8')));
 const requested=[];
 const server=http.createServer((req,res)=>{const host='127.0.0.1:'+server.address().port;const target=req.url==='/'?'/index.html':req.url;const r=resourceResponse(mount,{method:req.method,target,host:req.headers.host,allowedHost:host,origin:req.headers.origin,fetchSite:req.headers['sec-fetch-site']});
  const headers={...r.headers,'Content-Security-Policy':"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; img-src 'self' blob: data:; connect-src 'self'; worker-src 'self' blob:; font-src 'self'; object-src 'none'; frame-src 'none';base-uri 'none';form-action 'none'"};
  requested.push({method:req.method,target,status:r.status,bytes:r.body.length});res.writeHead(r.status,headers);res.end(r.body)
 });
 return {server,requested,mount};
}
