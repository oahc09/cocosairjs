import numpy as np,json,pathlib
j=json.load(open('/tmp/ex11-ao-depth-e50606de.json'));p=pathlib.Path('/tmp/ex11-ao-depth-e50606de')
randTex=np.array([238,91,87,255,251,44,119,255,247,64,250,255,232,5,225,255,253,177,140,255,250,51,84,255,243,76,97,255,252,36,232,255,235,100,24,255,252,36,158,255,254,20,142,255,245,135,124,255,251,43,121,255,253,31,145,255,235,98,160,255,240,146,198,255]).reshape(4,4,4)/255
EPS=1e-40
def norm2(x): return np.sum(x*x,axis=-1)
def norm(x): return np.sqrt(norm2(x))
def tangent(p,s): return (p[...,2]-s[...,2])/np.maximum(norm(s[...,:2]-p[...,:2]),EPS)
def tvec(t): return -t[...,2]/np.maximum(norm(t[...,:2]),EPS)
def sint(t): return t / np.sqrt(1+t*t)
def simulate(d,mode,wrongres=False,relative=False,randflip=False):
 t=d['textures']['depth'];w,h=t['width'],t['height'];depth=np.fromfile(p/t['file'],dtype='<f4').reshape(h,w).astype(float)
 y0,y1=round(18*h/400),round(30*h/400);x0,x1=round(355*w/640),round(605*w/640)
 yy,xx=np.mgrid[y0:y1,x0:x1];uv=np.stack(((xx+.5)/w,(yy+.5)/h),-1)
 res=np.array([640,400] if wrongres else [w,h]); invres=1/res; dims=np.array([w,h])
 r,r2,neg,maxRad=d['hbao']['radius'];focal=np.array(d['hbao']['misc'][:2]);bias=d['hbao']['misc'][2]
 ua=np.array(d['hbao']['uv'][:2]);ub=np.array(d['hbao']['uv'][2:]);proj=np.array(d['projection']).reshape(4,4,order='F'); inv=np.array(d['inverseProjection']).reshape(4,4,order='F')
 def fetch(u):
  coords=np.floor(u*dims).astype(int);coords=np.minimum(np.maximum(coords,0),dims-1);dz=depth[coords[...,1],coords[...,0]]
  if mode=='exact':
   center=(coords+.5)/dims;v=np.stack((center[...,0]*2-1,1-center[...,1]*2,dz,np.ones_like(dz)),-1)@inv.T
   out=v[...,:3]/v[...,3:];out[...,2]*=-1;return out
  if mode=='stock': dz=dz*2-1
  eye=proj[2,3]/(dz+proj[2,2])
  return np.concatenate(((ua*u+ub)*eye[...,None],eye[...,None]),-1)
 def mindiff(a,b,c):
  v1=b-a;v2=a-c;return np.where((norm2(v1)<norm2(v2))[...,None],v1,v2)
 P=fetch(uv);pr=fetch(uv+[invres[0],0]);pl=fetch(uv+[-invres[0],0]);pt=fetch(uv+[0,invres[1]]);pb=fetch(uv+[0,-invres[1]])
 dpu=mindiff(P,pr,pl);dpv=mindiff(P,pt,pb)*res[1]/res[0]
 rxy=np.floor(uv*res).astype(int)%4
 rand=randTex[3-rxy[...,1] if randflip else rxy[...,1],rxy[...,0]]
 rad=.5*r*focal[0]/P[...,2]*res[0];ns=np.minimum(8.,rad);step=rad/(ns+1);maxns=maxRad/step;clip=maxns<ns;ns=np.where(clip,np.maximum(np.floor(maxns+rand[...,2]),1),ns);step=np.where(clip,maxRad/ns,step)
 ao=np.zeros_like(rad)
 for i in range(8):
  ang=2*np.pi*i/8;c,s=np.cos(ang),np.sin(ang)
  dir=np.stack((c*rand[...,0]-s*rand[...,1],c*rand[...,1]+s*rand[...,0]),-1);delta=dir*step[...,None]*invres
  u=uv+np.round(rand[...,2,None]*delta*res)*invres;delta=np.round(delta*res)*invres
  T=delta[...,0,None]*dpu+delta[...,1,None]*dpv;tanH=tvec(T)+bias;sinH=sint(tanH)
  relh=np.zeros_like(rad);a=np.zeros_like(rad)
  for si in range(1,17):
   u+=delta;S=fetch(u);tanS=tangent(P,S);sinS=sint(tanS);d2=norm2(S-P);valid=(si<=ns)&(rad>=1)&(d2<r2)
   if relative:
    actual=u-uv;T=actual[...,0,None]*dpu+actual[...,1,None]*dpv;sinT=sint(tvec(T)+bias);rel=sinS-sinT;good=valid&(rel>relh);a+=np.where(good,(neg*d2+1)*(rel-relh),0);relh=np.where(good,rel,relh)
   else:
    good=valid&(tanS>tanH);a+=np.where(good,(neg*d2+1)*(sinS-sinH),0);tanH=np.where(good,tanS,tanH);sinH=np.where(good,sinS,sinH)
  ao+=a
 return 1-ao/8
for d in j['rows'][0]['aoDepthDiagnostics']:
 t=d['textures']['aoY'];w,h=t['width'],t['height'];x=slice(round(355*w/640),round(605*w/640));y=slice(round(18*h/400),round(30*h/400))
 actual=np.fromfile(p/t['file'],dtype='<f4').reshape(h,w)[y,x]
 print(d['name'],'actual',actual.mean(),actual.std())
 for wrong in (False,True):
  for mode in ('stock','scalar','exact'):
   for relative in (False,True):
    val=simulate(d,mode,wrong,relative)
    print(('nativeR' if not wrong else 'nativeFullR'),mode,'rel' if relative else 'stockTan','mean',round(val.mean(),6),'std',round(val.std(),6),'min',round(val.min(),6))
