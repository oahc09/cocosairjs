"""Independent existing control-region/clone delta oracle from original PNGs."""
import json,pathlib,sys
import numpy as np
from PIL import Image
p=pathlib.Path(sys.argv[1]); old=p/'actual-base-images'; new=p/'actual-green-default-images'; projected=p/'actual-green-projected-images'
read=lambda d,k: np.array(Image.open(d/(k+'.png')).convert('RGBA'))
rows=[]
for k in ['A-imported-and-B-self-built','A-B-C-active','A-unloaded-B-C-survive','capture-disabled','capture-destroyed']:
 a,b,c=(read(d,k) for d in (old,new,projected));d=(a!=b).any(axis=2);yy,xx=np.where(d);changed=int(d.sum())
 # Known C quad position: projected x~90, y~48, width/height under 18 pixels.
 # Exact same camera and geometry. Only interior of C can change; B and
 # entire background outside its projection must be identical.
 roi=np.zeros(d.shape,dtype=bool);roi[39:57,80:99]=True
 safe=int((d&~roi).sum())
 expected=[222,87,216,255];kind=k.startswith('capture-')
 row={'name':k,'changed':changed,'outsideCloneROI':safe,'projectedVsDefault':int((b!=c).any(axis=2).sum()),'oldCloneCenter':a[47,90].tolist(),'newCloneCenter':b[47,90].tolist(),'controlCenter':b[47,64].tolist(),'bounds':[int(xx.min()),int(yy.min()),int(xx.max()),int(yy.max())] if changed else None}
 row['pass']=(not safe and not row['projectedVsDefault'] and (changed==272 and row['newCloneCenter']==row['controlCenter']==expected if kind else changed==0))
 rows.append(row)
report={'rows':rows,'negativeControls':{'disabledOldStillCapture':rows[3]['changed'],'destroyedOldBlack':rows[4]['changed']},'pass':all(r['pass'] for r in rows)}
print(json.dumps(report,indent=2));assert report['pass']
