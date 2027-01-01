"""Independent closed-form parallelogram/UV mask and image delta oracle.
No browser JS results are used to construct expected pixels.
"""
import hashlib,json,pathlib,sys
import numpy as np
from PIL import Image
root=pathlib.Path(sys.argv[1]); n=256
y,x=np.mgrid[0:n,0:n]; X=(x+.5)*2/n-1; Y=1-(y+.5)*2/n
def inside(pose,mask):
    u=(X+.5)/(1+.25*pose)
    v=(Y+.25-.125*pose*u)/.5
    return (u>=0)&(u<(0.5 if mask else 1))&(v>=0)&(v<1)
def adjacent(a):
    p=np.pad(a,1); return p[1:-1,:-2]|p[1:-1,2:]|p[:-2,1:-1]|p[2:,1:-1]
def edge(pose,mask):
    a=inside(pose,mask); return ~a & adjacent(a)
def rgb(a):return np.array(Image.open(a).convert("RGBA"))
def hashfile(a):return hashlib.sha256(a.read_bytes()).hexdigest()
rows=[]
native_mask=None
for label in ('OPAQUE','MASK'):
    files={}
    for phase,pose in [('rest',0),('deform',1),('reset',0)]:
        name=label+'-'+phase
        cf=root/(name+'-color.png'); of=root/(name+'-outline.png')
        c=rgb(cf); o=rgb(of); expected=edge(pose,label=='MASK')
        marker=(o[:,:,0]>200)&(o[:,:,1]<130)&(o[:,:,2]<70)
        changed=(c!=o).any(axis=-1)
        source=(c[:,:,1]>70)&(c[:,:,1]>2*c[:,:,0].astype(np.int32))
        row={'label':label,'phase':phase,'exactColorMaskMismatch':int(np.sum(source!=inside(pose,label=='MASK'))),'outlineExpected':int(expected.sum()),'outlineObserved':int(marker.sum()),'outlineMismatch':int(np.sum(expected!=marker)),'changedInsideOrAway':int((changed&~expected).sum()),'changedExpected':int((changed&expected).sum()),'exactReset':None}
        if phase=='rest':files={'color':hashfile(cf),'outline':hashfile(of)}
        elif phase=='reset':row['exactReset']=files=={'color':hashfile(cf),'outline':hashfile(of)}
        if label=='MASK' and phase=='deform':native_mask=marker
        row['pass']=not row['exactColorMaskMismatch'] and not row['outlineMismatch'] and not row['changedInsideOrAway'] and row['changedExpected']==row['outlineExpected'] and row['exactReset'] is not False
        rows.append(row)
bad={'stalePose':edge(0,True),'missingCutout':edge(1,False),'missingOutline':np.zeros((n,n),dtype=bool),'wrongWidthTwo':(~inside(1,True)&adjacent(inside(1,True)|edge(1,True)))}
neg={name:int(np.sum(v!=native_mask)) for name,v in bad.items()}
report={'rows':rows,'negativeControls':neg,'pass':all(r['pass'] for r in rows) and all(v>0 for v in neg.values())}
print(json.dumps(report,indent=2)); assert report['pass']
