"""Independent native raw pixel & program trace oracle, no JS claim reused."""
import hashlib,json,pathlib,sys
from PIL import Image
import numpy as np
p=pathlib.Path(sys.argv[1]);r=json.loads(p.read_text());s=r['receipt'];raws=p.parent/(p.stem+'-raw');imgs=p.parent/(p.stem+'-images')
sha=lambda b:hashlib.sha256(b).hexdigest()
rows=[];actual={};expected={}
for name,meta in r['nativeRaw'].items():
 w,h=meta['width'],meta['height'];data=(raws/name).read_bytes();assert sha(data)==meta['sha256']
 arr=np.frombuffer(data,dtype='<f4' if name.endswith('.f32') else np.uint8).reshape(h,w,4)
 # Alpha=.5 source-over an opaque solid red on the left; base-only right.
 # RGBA8 rounds half to nearest 128. Consumer swaps red and green, stored as half float.
 base=np.array([255,0,0,255],np.uint8);left=np.array([128,0,128,255],np.uint8)
 if name.endswith('.f32'):
  base=(base[[1,0,2,3]]/255).astype(np.float16).astype(np.float32)
  left=(left[[1,0,2,3]]/255).astype(np.float16).astype(np.float32)
 want=np.empty_like(arr);want[:,:w//2]=left;want[:,w//2:]=base
 pngwant=np.rint(np.flipud(want)*255).astype(np.uint8) if name.endswith('.f32') else np.flipud(want)
 png=np.asarray(Image.open(imgs/(name.split('.')[0]+'.png')).convert('RGBA'))
 mismatch=int(np.sum(arr!=want));pngMismatch=int(np.sum(png!=pngwant))
 rows.append({'name':name,'size':[w,h],'elements':int(arr.size),'rawMismatch':mismatch,'pngMismatch':pngMismatch,'maxDelta':float(np.max(np.abs(arr.astype(float)-want.astype(float))))})
 actual[name]=arr;expected[name]=want
reset={q:(raws/f'first{q}').read_bytes()==(raws/f'restored{q}').read_bytes() for q in ['A.u8','B.f32']}
source=actual['firstA.u8'];consumer=actual['firstB.f32']
wrongBaseOnly=np.broadcast_to([255,0,0,255],source.shape)
wrongAlpha=expected['firstA.u8'].copy();wrongAlpha[:,:32]=[64,0,192,255]
wrongOrdering=np.zeros_like(consumer);wrongOrdering[:,:,3]=1
wrongSwizzle=(expected['firstA.u8']/255).astype(np.float16).astype(np.float32)
negative={'skipBlend':int(np.sum(source!=wrongBaseOnly)),'wrongBlend75Pct':int(np.sum(source!=wrongAlpha)),'consumerBeforeProducer':int(np.sum(consumer!=wrongOrdering)),'wrongConsumerChannelMap':int(np.sum(consumer!=wrongSwizzle))}
traces=s['traces'];links=[t for t in traces if t['method']=='link']
draws=[t for t in traces if t['method']=='draw']
assert [t['kind'] for t in links]==['BASE','BLEND','COMPOSITE'] and all(t['linked'] for t in links)
assert len(draws)==9 and [t['kind'] for t in draws]==['BASE','BLEND','COMPOSITE']*3
assert all(t['nativeProgram']==links[i%3]['program'] for i,t in enumerate(draws))
assert len({draws[i]['framebuffer'] for i in (0,3,6)})==3 and len({draws[i]['framebuffer'] for i in (2,5,8)})==1
assert not any(t['method']=='compile' and t['phase'].endswith('-frame') for t in traces)
compiles=[t for t in traces if t['method']=='compile']
assert len(compiles)>3 and all(sha(t['source'].encode())==t['sha256'] for t in compiles)
fault=[t for t in compiles if not t['success']];assert len(fault)==1 and fault[0]['kind']=='FAULT' and fault[0]['sha256']==s['errorObserved']['sourceSHA256']
assert len(s['terminal'])==2 and {x['state'] for x in s['terminal']}=={'ready','rejected'} and r['nativeAssetServer']==['entered asset request','released asset request']
report={'rows':rows,'nativeRawElements':sum(q['elements'] for q in rows),'exactABA':reset,'negativeControls':negative,'nativeProgramTrace':{'links':len(links),'draws':len(draws),'producerFboGenerations':3,'consumerFboGenerations':1,'nativeStageSourceHashes':len(compiles),'expectedNativeFaults':1},'pass':len(rows)==6 and all(not q['rawMismatch'] and not q['pngMismatch'] for q in rows) and all(reset.values()) and all(v>0 for v in negative.values())}
print(json.dumps(report,indent=2));assert report['pass']
