"""Scoped replay of original upstream transmission fixtures in normal sandbox.
The original fixture content and acceptance semantics remain unchanged.
"""
import base64,hashlib,json,pathlib,sys,threading
from urllib.parse import urlsplit
from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
from playwright.sync_api import sync_playwright
repo=pathlib.Path(sys.argv[1]).resolve();chrome=pathlib.Path(sys.argv[2]).resolve();out=pathlib.Path(sys.argv[3]);assert not out.exists();imgs=out.parent/(out.stem+'-images');imgs.mkdir()
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
class H(BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def do_GET(self):
  p=urlsplit(self.path).path
  if p=='/':raw=b'<!doctype html><link rel="icon" href="data:,"><div id="GameDiv"><div id="Cocos3dGameContainer"><canvas id="GameCanvas" width="384" height="256"></canvas></div></div>'; self.send_response(200);self.send_header('Content-Type','text/html');self.end_headers();self.wfile.write(raw);return
  if p=='/mixed.mjs':f=repo/'test/fixtures/transmission-mixed-slot/probe.mjs'
  elif p=='/multi.mjs':f=repo/'test/fixtures/transmission-multiview/probe.mjs'
  elif p.startswith('/build/'):f=(repo/p[1:]).resolve();assert f.is_relative_to(repo/'build')
  elif p in ['/vendor/custom-effects.json','/vendor/custom-layout.bin']:f=repo/'vendor/builtin-source/generated'/p.rsplit('/',1)[1]
  elif p=='/favicon.ico':self.send_response(204);self.end_headers();return
  else:self.send_error(404);return
  if not f.is_file():self.send_error(404);return
  raw=f.read_bytes();self.send_response(200);self.send_header('Content-Type',{'.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.bin':'application/octet-stream','.wasm':'application/wasm'}.get(f.suffix,'application/octet-stream'));self.end_headers();self.wfile.write(raw)
server=ThreadingHTTPServer(('127.0.0.1',0),H);t=threading.Thread(target=server.serve_forever,daemon=True);t.start();url=f'http://127.0.0.1:{server.server_port}/'
rows={};checks=[];runnerError=None;version=None
def check(test,label):checks.append({'pass':bool(test),'label':label})
try:
 with sync_playwright() as p:
  b=p.chromium.launch(executable_path=str(chrome),headless=True,chromium_sandbox=True,args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
  try:
   version=b.version
   for kind,q,name in [('mixed','lifecycle=1','legacy-mixed'),('mixed','pipeline=custom&lifecycle=1','custom-mixed'),('multi','','legacy-multi'),('multi','pipeline=custom','custom-multi')]:
    page=b.new_page(viewport={'width':384,'height':256});err=[];console=[]
    page.on('pageerror',lambda e:err.append(str(e)));page.on('console',lambda m:console.append({'type':m.type,'text':m.text[:1500]}) if m.type in ['error','warning'] else None)
    page.goto(url+'?'+q);page.add_script_tag(url=url+kind+'.mjs',type='module');page.wait_for_function('!!window.taauReceipt||!!window.taauError',timeout=90000)
    r=page.evaluate('({receipt:window.taauReceipt,error:window.taauError,shots:window.shots})');page.close()
    shots=r.pop('shots',{}) or {}
    for k,v in shots.items():(imgs/(name+'-'+k+'.png')).write_bytes(base64.b64decode(v.split(',')[1]))
    rows[name]={**r,'pageErrors':err,'console':console,'images':len(shots)}
    x=r['receipt'];check(not r['error'] and not err and x and x['webgl'],name+' native completed without page errors')
    if not x:continue
    if kind=='mixed':
     a,c=x['rows'];lc={z['name']:z for z in x['lifecycle']}
     check(a['captureGreen']==c['captureGreen']==870 and a['captureHash']==c['captureHash'],name+' split/mixed opaque capture exact')
     check(a['peerOnOpaqueROI']==a['peerOffOpaqueROI'] and c['peerOnOpaqueROI']==c['peerOffOpaqueROI'],name+' peer unaffected')
     check(a['captureGlassSample']==a['emptySample'] and c['captureGlassSample']==c['emptySample'],name+' glass never self-captured')
     check(lc['mixed-initial']['bound'] and not lc['live-opaque']['trans'] and lc['live-opaque']['restored'] and not lc['live-opaque']['bound'] and lc['live-glass']['bound'],name+' original material macro off/on restored')
     check(lc['all-glass']['captureGreen']==0 and lc['mixed-again']['captureGreen']==870 and lc['mixed-again']['peerGreen']==870,name+' mixed slots classification')
     check(lc['reparent-out']['restored'] and not lc['reparent-out']['bound'] and lc['reparent-back']['bound'],name+' reparent ownership')
     check(lc['camera-null']['captureSize'] is None and lc['camera-null']['restored'] and not lc['camera-null']['oldTargetValid'] and lc['camera-null']['mainVisibility']==x['origMainVisibility'],name+' teardown restores original ownership')
     check(lc['peer-camera']['captureSize']==[128,80] and lc['peer-camera']['offProjection']==x['peerOrthographic'] and lc['peer-camera']['offPriority']==4 and lc['peer-camera']['bound'] and lc['main-camera-return']['captureSize']==[96,96] and lc['main-camera-return']['bound'],name+' new/return camera correct')
    else:
     m={z['name']:z for z in x['rows']}
     check(m['single-A']['captured'][1]>150 and m['single-A']['captured'][2]<80 and m['single-B']['captured'][2]>150 and m['single-B']['captured'][1]<100,name+' independent native views')
     check(m['single-A']['main'][1]>m['single-A']['main'][2]+40 and m['single-B']['main'][2]>m['single-B']['main'][1]+40,name+' glass samples correct view')
     check(not x['limitation'] and 'main camera' in x['duplicate'],name+' stable duplicate rejection')
     for a,c in [('dual-A','single-A'),('dual-B','single-B'),('duplicate-preserved-B','single-B'),('B-survives-A-disable','single-B'),('restored-dual-A','single-A'),('restored-dual-B','single-B'),('resized-dual-A','single-A'),('resized-A-alone','single-A')]:
      check(m[a]['mainHash']==m[c]['mainHash'] and m[a]['captureHash']==m[c]['captureHash'],name+' native exact '+a)
     check(m['resized-dual-B']['captureSize']==[144,88] and m['resized-dual-B']['main'][2]>m['resized-dual-B']['main'][1]+40,name+' resized independent view')
     check(m['all-disabled']['external'] and m['all-disabled']['optics']==x['opticalOriginal'] and m['all-disabled']['info']==[1,1,1,1] and m['all-disabled']['visibilityA']==x['visibilityA'] and m['all-disabled']['visibilityB']==x['visibilityB'],name+' restored authored values')
  finally:b.close()
except Exception as e:runnerError=str(e)
finally:server.shutdown();server.server_close();t.join()
report={'sdk':sha(repo/'build/cocosair.module.js'),'chromeSHA':sha(chrome),'browser':version,'sandbox':True,'fixtureSHA':{k:sha(repo/'test/fixtures'/k/'probe.mjs') for k in ['transmission-mixed-slot','transmission-multiview']},'rows':rows,'checks':checks,'runnerError':runnerError,'pass':len(rows)==4 and not runnerError and all(x['pass'] for x in checks),'images':{f.name:sha(f) for f in imgs.glob('*.png')}};out.write_text(json.dumps(report,indent=2)+'\n');print(json.dumps({'pass':report['pass'],'checks':len(checks),'failed':[c for c in checks if not c['pass']],'runnerError':runnerError,'images':len(report['images'])},indent=2));sys.exit(0 if report['pass'] else 1)
