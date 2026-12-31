// Same frozen source, locked Jest, actual explicit discovered test sets.
// These are supplemental receipts, NOT the original entire inventory gate.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),zlib=require('node:zlib'),{spawn,execFileSync}=require('node:child_process');
const root=path.resolve(process.argv[2]),out=path.resolve(process.argv[3]);
const discovery=JSON.parse(fs.readFileSync(process.argv[4],'utf8')),nameReport=JSON.parse(fs.readFileSync(process.argv[5],'utf8'));
const frozen='b6f0d3d1217de49b8d8d06e8060e87624bcd5db2';
const head=()=>execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
if(head()!==frozen||discovery.jest.paths.length!==325||JSON.stringify(discovery.jest.paths)!==JSON.stringify(discovery.disk.paths))throw Error('frozen identity/discovery mismatch');
const c03='test/smoke/shaders-glass-trail-full-report.test.ts';
const names=nameReport.testResults.flatMap(r=>r.assertionResults.map(a=>a.fullName));
if(names.length!==110||new Set(names).size!==110||nameReport.numPendingTests!==110)throw Error('C03 discovery-only list mismatch');
const paths=discovery.jest.paths.filter(p=>p!==c03);
const chunk=(xs,n)=>Array.from({length:Math.ceil(xs.length/n)},(_,i)=>xs.slice(i*n,i*n+n));
const cgroups=chunk(names,5),groups=chunk(paths,20),plan=[];
for(let i=0;i<Math.max(cgroups.length,groups.length);i++){
 if(groups[i])plan.push({id:'suite-'+String(i).padStart(2,'0'),paths:groups[i]});
 if(cgroups[i])plan.push({id:'c03-'+String(i).padStart(2,'0'),paths:[c03],names:cgroups[i]});
}
fs.mkdirSync(out,{recursive:true});
const metadata={frozen,lockSha256:hash(fs.readFileSync(path.join(root,'package-lock.json'))),jest:require(path.join(root,'node_modules/jest/package.json')).version,discoverySha256:discovery.jest.sha256,groups:plan};
fs.writeFileSync(path.join(out,'plan.json'),JSON.stringify(metadata,null,2));
const quote=x=>x.replace(/[.*+?^$\{\}()|[\]\\]/g,'\\$&');
async function run(g){
 if(head()!==frozen)throw Error('frozen HEAD changed');
 const dir=path.join(out,g.id),done=path.join(dir,'terminal.json');
 if(fs.existsSync(done))return;
 fs.mkdirSync(dir,{recursive:true});const raw=path.join(dir,'report.json'),log=path.join(dir,'output.txt'),observer=path.resolve(__dirname,'inventory-suite-observer.cjs'),suiteDir=path.join(dir,'suite-observations');fs.mkdirSync(suiteDir,{recursive:true});
 const args=['--rootDir',root,'--json','--outputFile='+raw,'--runInBand','--logHeapUsage','--reporters=default','--reporters='+observer,'--runTestsByPath',...g.paths];
 if(g.names)args.push('--testNamePattern','^(?:'+g.names.map(quote).join('|')+')$');
 // Monitor actual temporary synthetic PNG creation; preserve unique bytes and
 // filename/hash witnesses. Never interfere with the production test's cleanup.
 const pngSeen=new Map(),unique=path.join(dir,'synthetic-png-unique');
 const scan=()=>{if(!g.names)return;for(const d of fs.readdirSync(os.tmpdir()).filter(n=>n.startsWith('c03-full-'))){const p=path.join(os.tmpdir(),d);let ls;try{ls=fs.readdirSync(p);}catch{continue}for(const file of ls.filter(n=>n.endsWith('.png'))){const key=d+'/'+file;if(pngSeen.has(key))continue;try{const data=fs.readFileSync(path.join(p,file));if(data.length<20||data.readUInt32BE(0)!==0x89504e47||data.subarray(-8,-4).toString()!=='IEND')continue;const sha=hash(data);pngSeen.set(key,sha);fs.mkdirSync(unique,{recursive:true});const q=path.join(unique,sha+'.png');if(!fs.existsSync(q))fs.writeFileSync(q,data);}catch{}}}};
 const fd=fs.openSync(log,'w'),start=Date.now();let result;const timer=setInterval(scan,250);
 try{result=await new Promise((resolve,reject)=>{const child=spawn(process.execPath,[path.join(root,'node_modules/jest/bin/jest.js'),...args],{cwd:root,env:{...process.env,NODE_OPTIONS:'--max-old-space-size=4096 --max-semi-space-size=8',AIR_SUITE_RECEIPTS:suiteDir},stdio:['ignore',fd,fd]});child.on('error',reject);child.on('close',(status,signal)=>resolve({status,signal}));});}
 finally{clearInterval(timer);scan();fs.closeSync(fd);}
 const terminal={...g,...result,elapsedMs:Date.now()-start,frozen,argv:args};
 if(fs.existsSync(raw)){
  const data=fs.readFileSync(raw),report=JSON.parse(data);terminal.reportSha256=hash(data);terminal.numTotalTests=report.numTotalTests;terminal.numPassedTests=report.numPassedTests;terminal.numFailedTests=report.numFailedTests;
  const ran=report.testResults.flatMap(t=>t.assertionResults.filter(a=>a.status==='passed'||a.status==='failed').map(a=>({name:a.fullName,status:a.status})));
  terminal.ran=ran;terminal.actualPaths=report.testResults.map(t=>path.relative(root,t.name)).sort();
  terminal.coverageMatches=g.names?JSON.stringify(ran.map(a=>a.name).sort())===JSON.stringify([...g.names].sort()):JSON.stringify(terminal.actualPaths)===JSON.stringify([...g.paths].sort());
  fs.writeFileSync(raw+'.gz',zlib.gzipSync(data));fs.unlinkSync(raw);
 }else terminal.coverageMatches=false;
 if(g.names){terminal.syntheticPNGsObserved=pngSeen.size;fs.writeFileSync(path.join(dir,'synthetic-png-observations.json'),JSON.stringify([...pngSeen],null,2));}
 // Atomic terminal receipt only after natural child exit; signal/failed exit
 // remains a failure, never relabelled as a pass.
 fs.writeFileSync(done+'.tmp',JSON.stringify(terminal,null,2));fs.renameSync(done+'.tmp',done);
 console.log(JSON.stringify({id:g.id,exit:result.status,signal:result.signal,coverage:terminal.coverageMatches,passed:terminal.numPassedTests,failed:terminal.numFailedTests,pngs:terminal.syntheticPNGsObserved??0}));
}
(async()=>{for(const g of plan)await run(g)})().catch(e=>{console.error(e);process.exitCode=1;});
