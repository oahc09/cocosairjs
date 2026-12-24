import hashlib, json, zipfile, pathlib, struct, sys
if len(sys.argv)!=3: raise SystemExit('usage: verify-windows-stage.py <staged-dir> <official-win-runtime-zip>')
base=pathlib.Path(sys.argv[1]); content=base/'content'; runtime=pathlib.Path(sys.argv[2])
def sha_file(p):
 h=hashlib.sha256()
 with p.open('rb') as f:
  for b in iter(lambda:f.read(1024*1024),b''):h.update(b)
 return h.hexdigest()
assert sha_file(runtime)=='995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3'
runtime_count=0;skipped=[]
with zipfile.ZipFile(runtime) as z:
 for e in z.infolist():
  if e.is_dir():continue
  if e.filename=='resources/default_app.asar':skipped.append(e.filename);continue
  dest=content/('CocosAirJSHostWitness.exe' if e.filename=='electron.exe' else e.filename)
  h=hashlib.sha256()
  with z.open(e) as src:
   for b in iter(lambda:src.read(1024*1024),b''):h.update(b)
  assert dest.stat().st_size==e.file_size and sha_file(dest)==h.hexdigest(),e.filename
  runtime_count+=1
r=json.load(open(base/'content-manifest.json'))
verify=0
for entry in r['manifest']:
 p=content/entry['path'];assert p.stat().st_size==entry['size'];assert sha_file(p)==entry['sha256'];verify+=1
assert len(list(p for p in content.rglob('*') if p.is_file()))==verify
p=content/r['launchPath'];data=p.read_bytes()[:4096];offset=struct.unpack_from('<I',data,0x3c)[0];assert data[:2]==b'MZ' and data[offset:offset+4]==b'PE\0\0' and struct.unpack_from('<H',data,offset+4)[0]==0x8664 and struct.unpack_from('<H',data,offset+24)[0]==0x20b
for f in (base/'steam-templates').glob('*'):
 s=f.read_text();assert s.count('{')==s.count('}') and ('@OWNER_DEPOT_ID@' in s or '@OWNER_APP_ID@' in s)
assert (base/'steam-templates'/'../content').resolve()==content.resolve()
out={'officialRuntimeFilesMatched':runtime_count,'excludedRuntimeDefaultApp':skipped,'allStagedMatched':verify,'bytes':r['totalBytes'],'peArch':'x86-64 PE32+','appManifestAssets':r['assets'],'steamTemplateStatus':'UNRESOLVED_OWNER_IDS_DO_NOT_UPLOAD','windowsExecution':'NOT_RUN'}
print(json.dumps(out,indent=2))
(base/'stage-verification.json').write_text(json.dumps(out,indent=2))
