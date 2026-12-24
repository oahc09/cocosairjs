const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript');
const root=path.resolve(__dirname,'../..'),sdkDir=path.join(root,'examples/refraction-sanctum/node_modules/cocosair/build/npm');
function createActionLabServer(){
 const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.ts':'text/javascript','.glb':'model/gltf-binary','.json':'application/json','.wasm':'application/wasm','.png':'image/png','.jpg':'image/jpeg','.css':'text/css'};
 return http.createServer((req,res)=>{try{const p=decodeURIComponent(new URL(req.url,'http://localhost').pathname);const base=p.startsWith('/build/')?sdkDir:root;let f=path.resolve(base,'.'+(base===sdkDir?p.slice(6):p));if(!f.startsWith(base+path.sep))throw Error('outside root');
 if(fs.existsSync(f)&&fs.statSync(f).isDirectory())f=path.join(f,'index.html');
 if(!fs.existsSync(f)&&f.endsWith('.js')&&fs.existsSync(f.slice(0,-3)+'.ts'))f=f.slice(0,-3)+'.ts';
 if(!fs.existsSync(f)||!fs.statSync(f).isFile())throw Error('not found');
 // Allow only the existing animation example and pinned SDK paths.
 if(base===root&&!f.startsWith(path.join(root,'examples/gltf-animation-contract')+path.sep))throw Error('not in action lab');
 const real=fs.realpathSync(f);if(!real.startsWith(base+path.sep))throw Error('path escaped');
 res.setHeader('Content-Type',mime[path.extname(f)]||'application/octet-stream');
 res.end(f.endsWith('.ts')?ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,importsNotUsedAsValues:ts.ImportsNotUsedAsValues.Remove}}).outputText:fs.readFileSync(f))
 }catch{res.writeHead(404).end('Not found')}})
}
module.exports={createActionLabServer};
