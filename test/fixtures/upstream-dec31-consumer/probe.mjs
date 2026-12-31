// Fixed trusted consumer, no arbitrary input/code execution.
import * as cc from 'cocosair.js';
import * as math from 'cocosair.js/math';
const checks={},observations={};const ok=(name,v)=>{checks[name]=!!v;if(!v)throw Error('consumer check: '+name);};
const reject=async(fn)=>{try{await fn();return null;}catch(e){return {name:e.name,code:e.code??null,message:String(e.message)};}};
let app,clock,asset,instance;
try{
 ok('installed public exports',typeof cc.createAirApp==='function'&&typeof cc.createAirVoxelProbeBaker==='function'&&typeof cc.AirMarchingCubes==='function'&&typeof math.Vec3==='function');
 const kernel=cc.createAirGaussianKernel({sigma:4,radius:10,filter:'linear'}),sum=kernel.taps.reduce((a,b)=>a+b.weight,0);
 const atlas=cc.makeAirVolumeAtlasLayout(16,8),T=cc.airVolumeTransmittance(Math.log(2),2);const field=new Float32Array([-1,1,-1,1,-1,1,-1,1]);const surface=new cc.AirMarchingCubes({resolution:2}).extract(field,0);
 observations.cpu={taps:kernel.taps.length,sum,atlas:atlas.atlasBytes,T,triangles:surface.triangles};ok('deterministic CPU effect contracts',kernel.taps.length<21&&Math.abs(sum-1)<1e-10&&Math.abs(T-.25)<1e-12&&surface.triangles>0);
 observations.invalidKernel=await reject(()=>cc.createAirGaussianKernel({sigma:NaN,radius:10}));ok('invalid CPU parameter rejected',observations.invalidKernel?.code==='AIR_E_GAUSSIAN_GLOW');
 app=await cc.createAirApp({canvas:'#GameCanvas',renderer:'webgl2',pixelRatioCap:1});
 const t=new cc.postProcess.TAA();t.temporalUpscale=true;t.reconstructionFilter='bilinear';t.resetHistory();ok('actual TAA public properties',t.temporalUpscale&&t.historyRevision===1&&t.reconstructionFilter==='bilinear');
 observations.volumeCapability=cc.airVolumetricParticleCapability();observations.volumeError=await reject(()=>cc.createAirVolumetricParticleField(app,{count:1000,width:64,height:64}));observations.voxelError=await reject(()=>cc.createAirVoxelProbeBaker(app));
 ok('native unsupported not false success',!observations.volumeCapability.native&&observations.volumeCapability.fallback==='billboard-2d'&&observations.volumeError?.code==='AIR_E_VOLUME_DEVICE'&&observations.voxelError?.code==='AIR_E_VOXEL_BACKEND');
 const scene=new cc.Scene('installed fixed consumer');const n=new cc.Node('camera');scene.addChild(n);n.setPosition(0,0,5);n.lookAt(cc.Vec3.ZERO);const cam=n.addComponent(cc.Camera);cam.projection=cc.Camera.ProjectionType.ORTHO;cam.orthoHeight=1.5;cam.clearFlags=cc.Camera.ClearFlag.SOLID_COLOR;cam.clearColor=new cc.Color(0,0,0,255);
 const rt=new cc.RenderTexture();rt.reset({width:64,height:64});cam.targetTexture=rt;app.run(scene);clock=cc.createStepClock({stepTimeoutMs:10000});clock.begin();await clock.step();const first=rt.readPixels();ok('no false early content',first[(32*64+32)*4+1]===0);
 const began=performance.now();asset=await new cc.GLTFLoader().loadAsync('/slow.gltf');observations.assetMillis=performance.now()-began;instance=asset.instantiate();scene.addChild(instance.root);await clock.step();await clock.step();const px=rt.readPixels();const center=Array.from(px.subarray((32*64+32)*4,(32*64+32)*4+4));observations.center=center;observations.frameHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',px)),b=>b.toString(16).padStart(2,'0')).join('');ok('slow real asset then first native frame',observations.assetMillis>=75&&center[1]>150&&center[0]<80);
 const c=document.createElement('canvas');c.width=c.height=64;const ctx=c.getContext('2d'),image=ctx.createImageData(64,64);for(let y=0;y<64;y++)image.data.set(px.subarray((63-y)*256,(64-y)*256),y*256);ctx.putImageData(image,0,0);window.consumerImage=c.toDataURL('image/png');
 observations.missing=await reject(()=>new cc.GLTFLoader().loadAsync('/missing.gltf'));ok('actual missing asset rejects',!!observations.missing&&/404|fetch|HTTP/i.test(observations.missing.message));
 const controller=new AbortController();const pending=new cc.GLTFLoader({signal:controller.signal}).loadAsync('/cancel.gltf');setTimeout(()=>controller.abort(),30);observations.aborted=await reject(()=>pending);ok('actual delayed load cancellation',!!observations.aborted&&/abort|cancel/i.test(observations.aborted.name+' '+observations.aborted.message));
 const device=cc.director.root.device,make=frag=>device.createShader(new cc.gfx.ShaderInfo('fixed-consumer-driver-error',[new cc.gfx.ShaderStage(cc.gfx.ShaderStageFlagBit.VERTEX,'void main(){gl_Position=vec4(0.0,0.0,0.0,1.0);}'),new cc.gfx.ShaderStage(cc.gfx.ShaderStageFlagBit.FRAGMENT,frag)]));const shader=make('precision highp float;\nvoid main(){gl_FragColor=vec4(1.0);}');observations.shader=await reject(()=>{void shader.gpuShader;});shader.destroy();ok('real driver compilation failure',observations.shader?.code==='AIR_E_SHADER_COMPILE');
 window.consumerReceipt={checks,observations,ok:true};
}catch(e){window.consumerReceipt={checks,observations,ok:false,error:String(e.stack||e)};}finally{clock?.end();instance?.dispose();asset?.destroy();await app?.close();}
