"""Generate only reviewed, legal glTF reference geometry and a 4x4 PNG."""
import hashlib, json, pathlib, struct, zlib
ROOT = pathlib.Path(__file__).resolve().parent / 'assets'
ROOT.mkdir(exist_ok=True)
def write(name, data):
    (ROOT/name).write_bytes(data)
def png_chunk(tag, payload):
    return struct.pack('>I', len(payload)) + tag + payload + struct.pack('>I', zlib.crc32(tag+payload)&0xffffffff)
# PNG rows top-down: alpha-0.25 yellow bottom right tests both OPAQUE and MASK.
palette = [(255,0,0,255), (0,255,0,255), (0,0,255,255), (255,255,0,64)]
raw=b''.join(b'\0'+bytes(x for i in range(4) for x in palette[(j//2)*2+i//2]) for j in range(4))
write('quadrants.png',b'\x89PNG\r\n\x1a\n'+png_chunk(b'IHDR',struct.pack('>IIBBBBB',4,4,8,6,0,0,0))+png_chunk(b'IDAT',zlib.compress(raw,9))+png_chunk(b'IEND',b''))
def gltf(case, positions, color, textured=False, mask=False):
    n=len(positions)//3
    norms=[0,0,1]*n
    uv=[0,1,1,1,1,0,0,0] if textured else [0,1,1,1,.5,0]
    indices=[0,1,2,0,2,3] if textured else [0,1,2]
    arrays=[struct.pack('<'+'f'*len(x),*x) for x in [positions,norms,uv]]+[struct.pack('<'+'H'*len(indices),*indices)]
    offsets=[];cursor=0
    for a in arrays:
        offsets.append(cursor);cursor+=len(a)
    binname=case+'.bin';write(binname,b''.join(arrays))
    accessors=[{'bufferView':0,'componentType':5126,'count':n,'type':'VEC3','min':[min(positions[i::3]) for i in range(3)],'max':[max(positions[i::3]) for i in range(3)]},
        {'bufferView':1,'componentType':5126,'count':n,'type':'VEC3'},
        {'bufferView':2,'componentType':5126,'count':n,'type':'VEC2'},
        {'bufferView':3,'componentType':5123,'count':len(indices),'type':'SCALAR'}]
    pbr={'baseColorFactor':color,'metallicFactor':0,'roughnessFactor':1}
    material={'extensions':{'KHR_materials_unlit':{}},'pbrMetallicRoughness':pbr,'alphaMode':'MASK' if mask else 'OPAQUE','doubleSided':True}
    doc={'asset':{'version':'2.0','generator':'Independent G01 trusted legal assets'},'extensionsUsed':['KHR_materials_unlit'],
         'buffers':[{'uri':binname,'byteLength':cursor}],'bufferViews':[{'buffer':0,'byteOffset':o,'byteLength':len(a),'target':34963 if i==3 else 34962} for i,(o,a) in enumerate(zip(offsets,arrays))],
         'accessors':accessors,'materials':[material],'meshes':[{'primitives':[{'attributes':{'POSITION':0,'NORMAL':1,'TEXCOORD_0':2},'indices':3,'material':0}]}],
         'nodes':[{'mesh':0}],'scenes':[{'nodes':[0]}],'scene':0}
    if textured:
        pbr['baseColorTexture']={'index':0}
        doc.update(images=[{'uri':'quadrants.png'}],samplers=[{'magFilter':9728,'minFilter':9728,'wrapS':33071,'wrapT':33071}], textures=[{'sampler':0,'source':0}])
    if mask:material['alphaCutoff']=.5
    write(case+'.gltf',(json.dumps(doc,sort_keys=True,indent=2)+'\n').encode())
triangle=[-.8,-.8,0,.8,-.8,0,0,.8,0]
quad=[-.75,-.75,0,.75,-.75,0,.75,.75,0,-.75,.75,0]
gltf('triangle-green',triangle,[0,1,0,1])
gltf('triangle-linear',triangle,[.25,.5,.75,1])
gltf('quad-opaque',quad,[1,1,1,1],True)
gltf('quad-mask',quad,[1,1,1,1],True,True)
def srgb(x):return round(255*(12.92*x if x<=.0031308 else 1.055*x**(1/2.4)-.055))
def gamma2(x):return round(255*x**.5)
def roi(name,xy,three,cocos=None):return {'name':name,'xy':xy,'three':three,'cocosair':cocos if cocos else three}
black=[0,0,0,255];red=[255,0,0,255];green=[0,255,0,255];blue=[0,0,255,255];yellow=[255,255,0,255]
files={p.name:{'sha256':hashlib.sha256(p.read_bytes()).hexdigest(),'bytes':p.stat().st_size} for p in sorted(ROOT.iterdir()) if p.name!='manifest.json'}
cases=[
 {'id':'triangle-green','files':['triangle-green.gltf','triangle-green.bin'],'triangles':1,'roi':[roi('center',[48,48],green),roi('outside',[5,5],black)]},
 {'id':'triangle-linear','files':['triangle-linear.gltf','triangle-linear.bin'],'triangles':1,'roi':[roi('center',[48,48],[srgb(x) for x in [.25,.5,.75]]+[255],[gamma2(x) for x in [.25,.5,.75]]+[255]),roi('outside',[5,5],black)]},
 {'id':'quad-opaque','files':['quad-opaque.gltf','quad-opaque.bin','quadrants.png'],'triangles':2,'roi':[roi('top-left',[28,28],red),roi('top-right',[68,28],green),roi('bottom-left',[28,68],blue),roi('bottom-right',[68,68],yellow),roi('outside',[5,5],black)]},
 {'id':'quad-mask','files':['quad-mask.gltf','quad-mask.bin','quadrants.png'],'triangles':2,'roi':[roi('top-left',[28,28],red),roi('top-right',[68,28],green),roi('bottom-left',[28,68],blue),roi('masked',[68,68],black),roi('outside',[5,5],black)]}
]
manifest={'schema':'G01-fixed-reference-normal-assets/1','provenance':'independently authored legal glTF 2.0, external fixed buffers and simple PNG; no user-supplied files','settings':{'width':96,'height':96,'dpr':1,'samples':1,'orthographic':[-1,1,1,-1,.1,4],'cameraZ':2,'background':[0,0,0,255],'roiRadius':2,'channelToleranceBytes':2,'threeOutput':'sRGB IEC transfer, no tone mapping','cocosairOutput':'known vendor gamma2 (sqrt linear), HDR off / linear tone mapping; compare independently, not expected byte identity across engines'},'files':files,'cases':cases}
write('manifest.json',(json.dumps(manifest,sort_keys=True,indent=2)+'\n').encode())
