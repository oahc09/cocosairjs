"""Actual browser normal sandbox, server only on loopback."""
import sys,pathlib,threading,json,hashlib,base64,io
from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
from playwright.sync_api import sync_playwright
from urllib.parse import urlsplit
from PIL import Image
fixture=pathlib.Path(__file__).resolve().parent;repo=pathlib.Path(sys.argv[1]).resolve();chrome=pathlib.Path(sys.argv[2]).resolve();out=pathlib.Path(sys.argv[3]).resolve();assert not out.exists()
entered=threading.Event();release=threading.Event();server_rows=[];stream=io.BytesIO();Image.new('RGBA',(4,4),(255,255,255,255)).save(stream,format='PNG');asset=stream.getvalue()
class H(BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def send(self,data,ctype,status=200):
  self.send_response(status);self.send_header('Content-Type',ctype);self.send_header('Content-Length',len(data));self.end_headers();self.wfile.write(data)
 def do_GET(self):
  p=urlsplit(self.path).path
  if p=='/asset.png':
   server_rows.append('entered asset request');entered.set()
   ok=release.wait(20);server_rows.append('released asset request' if ok else 'asset deadline');self.send(asset if ok else b'deadline','image/png' if ok else 'text/plain',200 if ok else 503);return
  if p=='/control/entered':
   ok=entered.wait(20);self.send(b'entered' if ok else b'deadline','text/plain',200 if ok else 503);return
  if p=='/control/release':
   release.set();self.send(b'released','text/plain');return
  if p=='/':f=fixture/'index.html'
  elif p=='/fixture/probe.mjs':f=fixture/'probe.mjs'
  elif p.startswith('/build/'):
   f=(repo/'build'/p[len('/build/'):]).resolve()
   if not f.is_relative_to(repo/'build'):self.send_error(404);return
  elif p=='/favicon.ico':self.send_response(204);self.end_headers();return
  else:self.send_error(404);return
  if not f.is_file():self.send_error(404);return
  self.send(f.read_bytes(),{'.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.json':'application/json'}.get(f.suffix,'text/html'))
s=ThreadingHTTPServer(('127.0.0.1',0),H);t=threading.Thread(target=s.serve_forever,daemon=True);t.start();url=f'http://127.0.0.1:{s.server_port}/';errs=[];console=[];requests=[];result={};runner_error=None
def sha(f):return hashlib.sha256(f.read_bytes()).hexdigest()
args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'];before=sha(repo/'build/cocosair.module.js');version=None
try:
 with sync_playwright() as p:
  b=p.chromium.launch(executable_path=str(chrome),headless=True,chromium_sandbox=True,args=args)
  try:
   version=b.version;page=b.new_page(viewport={'width':64,'height':64});page.on('pageerror',lambda e:errs.append(str(e)));page.on('console',lambda m:console.append({'type':m.type,'text':m.text[:4000]}) if m.type in ['error','warning'] else None);page.on('response',lambda r:requests.append({'path':urlsplit(r.url).path,'status':r.status}))
   page.goto(url);page.wait_for_function('!!window.cameraDone',timeout=45000);result=page.evaluate('window.cameraReceipt');page.close()
  finally:b.close()
except Exception as e:runner_error=str(e)
finally:release.set();s.shutdown();s.server_close();t.join()
assert before==sha(repo/'build/cocosair.module.js');receipt=result or {};captures=receipt.pop('captures',{});imgs=out.parent/(out.stem+'-images');imgs.mkdir()
for k,v in captures.items():(imgs/(k+'.png')).write_bytes(base64.b64decode(v))
raw=receipt.pop('rawCaptures',{});raws=out.parent/(out.stem+'-raw');raws.mkdir();rawMeta={}
for k,v in raw.items():
 filename=k+('.f32' if v['type']=='Float32Array' else '.u8');(raws/filename).write_bytes(base64.b64decode(v['bytes']));rawMeta[filename]={key:val for key,val in v.items() if key!='bytes'};rawMeta[filename]['sha256']=sha(raws/filename)
report={'nativeRaw':rawMeta,'sdk':before,'chromeSHA':sha(chrome),'browserVersion':version,'sandbox':True,'args':args,'errors':errs,'console':console,'responses':requests,'runnerError':runner_error,'nativeAssetServer':server_rows,'assetSHA':hashlib.sha256(asset).hexdigest(),'receipt':receipt,'imageSHA':{f.name:sha(f) for f in imgs.glob('*.png')}};out.write_text(json.dumps(report,indent=2)+'\n');print(json.dumps({'runnerError':runner_error,'pageErrors':errs,'checks':receipt.get('checks'),'terminal':receipt.get('terminal'),'error':receipt.get('error'),'result':receipt.get('result'),'closed':receipt.get('closed'),'images':len(captures)},indent=2))
sys.exit(0 if receipt.get('result')=='PASS_SCOPED_KNOWN_WEBGL2_MULTIPASS' and not errs and not runner_error and receipt.get('closed')=='released' else 1)
