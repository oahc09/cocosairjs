# Same 1px threshold as native G06; independent CPU comparison of actual target PNGs.
import sys,json,pathlib
from PIL import Image
import numpy as np
p=pathlib.Path(sys.argv[1]);q=json.load(open(sys.argv[2]));out=pathlib.Path(sys.argv[3]);assert not out.exists()
W=H=256;base=np.array([[-.5,-.25,0],[.5,-.25,0],[.5,.25,0],[-.5,.25,0]],float);tex=np.array([0,1,1,0]);move=np.array([[0,0,0],[.25,.125,.2],[.25,.125,.2],[0,0,0]]);xy=(np.arange(W)+.5)/W*2-1;X,Y=np.meshgrid(xy,xy)
def expected(pose,oblique,masked):
 v=base+pose*move
 if oblique:v=v@np.array([[.8,0],[0,1],[-.6,0]])
 else:v=v[:,:2]
 result=np.zeros((H,W),bool)
 for t in ([0,1,2],[0,2,3]):
  a,b,c=v[t];den=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1]);u=((b[1]-c[1])*(X-c[0])+(c[0]-b[0])*(Y-c[1]))/den;v1=((c[1]-a[1])*(X-c[0])+(a[0]-c[0])*(Y-c[1]))/den;w=1-u-v1
  inside=(np.minimum(np.minimum(u,v1),w)>=-1e-7)
  if masked:inside &= (u*tex[t[0]]+v1*tex[t[1]]+w*tex[t[2]]<.5)
  result|=inside
 return result
def pixelmask(file,kind):
 a=np.array(Image.open(file).convert('RGBA'))[::-1].astype(np.int16);return (a[:,:,1]>70)&(a[:,:,1]>2*a[:,:,0]) if kind=='color' else a[:,:,0]>127
def dilate(a):
 padded=np.pad(a,1);return np.logical_or.reduce([padded[dy:dy+H,dx:dx+W] for dy in range(3) for dx in range(3)])
def compare(a,b):return {'changed':int(np.count_nonzero(a!=b)),'outside1':int(np.count_nonzero(a&~dilate(b)))+int(np.count_nonzero(b&~dilate(a)))}
rows=[]
for name in sorted(q['imageSHA']):
 angle,alpha,phase,kind=name[:-4].split('-');pose=int(phase=='deform');obs=pixelmask(p/name,kind);exp=expected(pose,angle=='oblique' and kind=='shadow',alpha=='MASK');c=compare(obs,exp);assert not c['outside1'];rows.append({'name':name,'actual':int(obs.sum()),'oracle':int(exp.sum()),**c})
a=pixelmask(p/'oblique-MASK-deform-shadow.png','shadow');negative={'stalePose':compare(a,expected(0,True,True)),'wrongLightProjection':compare(a,expected(1,False,True)),'ignoredCutout':compare(a,expected(1,True,False))};assert all(v['outside1']>0 for v in negative.values());resets=[]
for angle in ['aligned','oblique']:
 for alpha in ['OPAQUE','MASK']:
  for kind in ['color','depth','shadow']:
   a=p/f'{angle}-{alpha}-rest-{kind}.png';b=p/f'{angle}-{alpha}-reset-{kind}.png';resets.append({'name':a.name,'byteExact':a.read_bytes()==b.read_bytes()})
r={'scope':'Independent PNG raster verification from observed native target, same 1px silhouette tolerance; deliberately wrong oracle controls are offline comparison only.','frames':rows,'negativeControls':negative,'resetPNG':resets};out.write_text(json.dumps(r,indent=2)+'\n')
