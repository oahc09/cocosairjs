import fs from 'node:fs';
import path from 'node:path';
import { ImageAsset, compressType } from '../../src/cocos/asset/assets/image-asset';
import { Format } from '../../src/cocos/gfx';
const raw = (name: string): Uint8Array => new Uint8Array(fs.readFileSync(path.join(__dirname, '../fixtures/raw-astc', name + '.astc')));
const formatCases = [
    ['color-5x4',9,7,Format.ASTC_RGBA_5X4],
    ['color-4x4',7,5,Format.ASTC_RGBA_4X4],
    ['color-12x10',13,11,Format.ASTC_RGBA_12X10],
] as const;
test.each(formatCases)('normal raw ASTC and embedded transport %s', (name,w,h,format) => {
    const bytes=raw(name);
    for(const offset of [0,3]){
        const envelope=new Uint8Array(bytes.length+offset+5);
        envelope.set(bytes,offset);
        const result=ImageAsset.parseCompressedTextures(envelope.subarray(offset,offset+bytes.length),compressType.ASTC);
        expect([result.width,result.height,result.format]).toEqual([w,h,format]);
        expect(result._data).toEqual(bytes.subarray(16));
    }
});
test('merged native mip container keeps every exact source block and dimensions',()=>{
    const first=raw('color-5x4'),second=raw('color-5x4-mip1');
    const merged=ImageAsset.mergeCompressedTextureMips([first,second]);
    const transport=new Uint8Array(merged.length+8);transport.set(merged,3);
    const result=ImageAsset.parseCompressedTextures(transport.subarray(3,3+merged.length),compressType.ASTC);
    expect([result.width,result.height,result.format]).toEqual([9,7,Format.ASTC_RGBA_5X4]);
    expect(result.mipmapLevelDataSize).toEqual([64,16]);
    expect(Buffer.from(result._data as Uint8Array)).toEqual(Buffer.concat([first.subarray(16),second.subarray(16)]));
});
