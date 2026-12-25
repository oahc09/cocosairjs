import {test} from 'node:test';
import assert from 'node:assert/strict';
import {classifyWindowsGpu as check} from './electron-fixture/windows-gpu-evidence.mjs';
const nvidia={active:true,vendorId:0x10de,deviceId:0x2504,driverVersion:'32.0.15.6000'};
const gl='ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002504) Direct3D11 vs_5_0 ps_5_0, D3D11)';
const info=(...gpuDevice)=>({gpuDevice});
for(const renderer of ['ANGLE (Microsoft, D3D11 WARP)','ANGLE (Microsoft, d3d12 warp)','llvmpipe (LLVM)','softpipe','SwiftShader Device (Subzero)','Microsoft Basic Render Driver','Software Rasterizer'])
 test(renderer,()=>assert.equal(check(renderer,info(nvidia)).status,'software'));
for(const [label,r,details] of [
 ['empty', '',info(nvidia)],['missing renderer',null,info(nvidia)],['missing adapter',gl,undefined],
 ['none active',gl,info({...nvidia,active:false})],['two active',gl,info(nvidia,nvidia)],
 ['wrong device',gl,info({...nvidia,deviceId:1})],['wrong vendor',gl,info({...nvidia,vendorId:0x8086})],
 ['redacted id',gl.replace(' (0x00002504)',''),info(nvidia)],['driver absent',gl,info({...nvidia,driverVersion:null})],
 ['inactive physical alongside active mismatch',gl,info({...nvidia,active:false},{...nvidia,deviceId:1})],
 ['ambiguous names',gl.replace('GeForce','Intel GeForce'),info(nvidia)]])
 test(label,()=>assert.equal(check(r,details).status,'unverified'));
test('software adapter selected despite live hardware-looking string',()=>assert.equal(check(gl,info({...nvidia,vendorId:0x1414,deviceId:0x8c})).status,'software'));
test('reported software rendering',()=>assert.equal(check(gl,{...info(nvidia),auxAttributes:{softwareRendering:true}}).status,'software'));
test('active adapter description flags software',()=>assert.equal(check(gl,info({...nvidia,deviceString:'Microsoft Basic Render Driver'})).status,'software'));
for(const [vendor,vid] of [['NVIDIA',0x10de],['AMD',0x1002],['Intel',0x8086],['Qualcomm',0x5143]])
 test('matched '+vendor+' reports candidate only',()=>assert.deepEqual(check('ANGLE ('+vendor+', GPU (0x00002504) D3D11)',info({...nvidia,active:false},{...nvidia,vendorId:vid})),{status:'hardware-candidate',vendorId:vid,deviceId:nvidia.deviceId,driverVersion:nvidia.driverVersion}));
