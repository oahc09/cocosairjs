"""Own deterministic constant image, encoded by official Khronos KTX CLI.
Take the validated ASTC level bytes into the standalone 16-byte ASTC container.
No external texture asset or third-party input.
"""
from pathlib import Path
import os,struct,subprocess,tempfile
from PIL import Image
ktx=os.environ.get('KTX','ktx')
root=Path(__file__).resolve().parent
with tempfile.TemporaryDirectory() as folder:
    for width,height,block_x,block_y,name in [(9,7,5,4,'color-5x4'),(4,3,5,4,'color-5x4-mip1'),(7,5,4,4,'color-4x4'),(8,8,4,4,'color-aligned-4x4'),(13,11,12,10,'color-12x10')]:
        inp=Path(folder)/'own.png'
        out=Path(folder)/'own.ktx2'
        Image.new('RGBA',(width,height),(64,128,192,255)).save(inp)
        subprocess.run([ktx,'create','--format',f'ASTC_{block_x}x{block_y}_UNORM_BLOCK','--assign-tf','linear',str(inp),str(out)],check=True)
        subprocess.run([ktx,'validate',str(out)],check=True)
        data=out.read_bytes()
        start,length,_=struct.unpack_from('<QQQ',data,80)
        assert length==((width+block_x-1)//block_x)*((height+block_y-1)//block_y)*16
        header=bytes.fromhex('13 aba15c')+bytes((block_x,block_y,1))+width.to_bytes(3,'little')+height.to_bytes(3,'little')+b'\x01\0\0'
        (root/(name+'.astc')).write_bytes(header+data[start:start+length])
