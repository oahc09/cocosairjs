import sys,pathlib,threading,json,hashlib,mimetypes,base64
from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
from playwright.sync_api import sync_playwright
from urllib.parse import urlsplit
fixture=pathlib.Path(__file__).resolve().parent;repo=pathlib.Path(sys.argv[1]).resolve();chrome=pathlib.Path(sys.argv[2]).resolve();out=pathlib.Path(sys.argv[3]).resolve();assert not out.exists()
class H(BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def do_GET(self):
  p=urlsplit(self.path).path
  if p=='/':f=fixture/'index.html'
  elif p=='/fixture/probe.mjs':f=fixture/'probe.mjs'
  elif p=='/authored.glb':f=fixture/'authored.glb'
  elif p in ('/vendor/custom-effects.json','/vendor/custom-layout.bin'):f=repo/'vendor/builtin-source/generated'/p.rsplit('/',1)[1]
  elif p.startswith('/build/'):
   f=(repo/'build'/p[len('/build/'):]).resolve()
   if not f.is_relative_to(repo/'build'):self.send_error(404);return
  elif p=='/favicon.ico':self.send_response(204);self.end_headers();return
  else:self.send_error(404);return
  if not f.is_file():self.send_error(404);return
  data=f.read_bytes();self.send_response(200);self.send_header('Content-Type',{'.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.json':'application/json','.bin':'application/octet-stream','.glb':'model/gltf-binary'}.get(f.suffix,'text/html'));self.send_header('Content-Length',len(data));self.end_headers();self.wfile.write(data)
s=ThreadingHTTPServer(('127.0.0.1',0),H);t=threading.Thread(target=s.serve_forever,daemon=True);t.start();url=f'http://127.0.0.1:{s.server_port}/';errs=[];console=[];requests=[]
def sha(f):return hashlib.sha256(f.read_bytes()).hexdigest()
args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'];before=sha(repo/'build/cocosair.module.js')
try:
 with sync_playwright() as p:
  b=p.chromium.launch(executable_path=str(chrome),headless=True,chromium_sandbox=True,args=args)
  try:
   version=b.version;page=b.new_page(viewport={'width':128,'height':96});page.on('pageerror',lambda e:errs.append(str(e)));page.on('console',lambda m:console.append(m.text[:1500]) if m.type in ['error','warning'] else None);page.on('response',lambda r:requests.append({'path':urlsplit(r.url).path,'status':r.status}))
   page.goto(url+'?backend=webgl2&optics='+ (sys.argv[4] if len(sys.argv)>4 else '0'));page.wait_for_function('!!window.cameraDone || !!window.cameraError',timeout=60000);result=page.evaluate('({receipt:window.cameraReceipt,error:window.cameraError})');page.close()
  finally:b.close()
finally:s.shutdown();s.server_close();t.join()
assert before==sha(repo/'build/cocosair.module.js');receipt=result.get('receipt') or {};captures=receipt.pop('captures',{});imgs=out.parent/(out.stem+'-images');imgs.mkdir();
for k,v in captures.items():(imgs/(k+'.png')).write_bytes(base64.b64decode(v))
report={'sdk':before,'chromeSHA':sha(chrome),'browserVersion':version,'sandbox':True,'args':args,'errors':errs,'warnings':console,'responses':requests,'error':result.get('error'),'receipt':receipt,'imageSHA':{f.name:sha(f) for f in imgs.glob('*.png')}};out.write_text(json.dumps(report,indent=2)+'\n');print(json.dumps({'error':report['error'],'pageErrors':errs,'rows':receipt.get('rows'),'closed':receipt.get('closed'),'pass':receipt.get('pass'),'images':len(captures)},indent=2))

sys.exit(0 if receipt.get('pass') and receipt.get('closed')=='released' and not errs and not result.get('error') else 1)
