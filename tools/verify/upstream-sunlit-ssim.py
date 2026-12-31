"""Fixed visual ROI and Gaussian window SSIM for EX11 native screenshots.
Inputs are actual same-viewport browser canvas PNGs, not image-generation assets.
Requires Pillow, NumPy and SciPy (offline diagnostic, not SDK/runtime dependencies)."""
from pathlib import Path
import argparse,json
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

def ssim(a,b):
    # Wang et al. local 11x11 Gaussian window (sigma=1.5), display-coded RGB.
    # Crop 5 px per edge to avoid reflected padding affecting the reported ROI.
    m=gaussian_filter(a,(1.5,1.5,0),truncate=3.3333333333)
    n=gaussian_filter(b,(1.5,1.5,0),truncate=3.3333333333)
    v=gaussian_filter(a*a,(1.5,1.5,0),truncate=3.3333333333)-m*m
    w=gaussian_filter(b*b,(1.5,1.5,0),truncate=3.3333333333)-n*n
    c=gaussian_filter(a*b,(1.5,1.5,0),truncate=3.3333333333)-m*n
    score=((2*m*n+6.5025)*(2*c+58.5225))/((m*m+n*n+6.5025)*(v+w+58.5225))
    return float(score[5:-5,5:-5].mean())

def read(p): return np.array(Image.open(p).convert("RGB"),dtype=np.float64)

def main():
    a=argparse.ArgumentParser()
    a.add_argument("reference",type=Path);a.add_argument("candidates",nargs="+",type=Path)
    args=a.parse_args();ref=read(args.reference)
    if ref.shape!=(400,640,3): raise SystemExit("EX11 fixed desktop viewport must be 640x400")
    regions={"full":[0,400,0,640],"core":[65,390,40,600],"pool":[210,310,210,435],"upper_architecture":[100,185,110,510]}
    result={"reference":args.reference.name,"method":"11x11 Gaussian sigma1.5, display-coded RGB, 5px crop","regions_y0_y1_x0_x1":regions,"coreThreshold":.95,"rows":[]}
    for p in args.candidates:
        b=read(p)
        if ref.shape!=b.shape: raise SystemExit("candidate extent differs")
        scores={name:ssim(ref[y0:y1,x0:x1],b[y0:y1,x0:x1]) for name,(y0,y1,x0,x1) in regions.items()}
        result["rows"].append({"name":p.name,"scores":scores,"corePass":scores["core"]>=.95})
    print(json.dumps(result,indent=2))
if __name__=="__main__":main()
