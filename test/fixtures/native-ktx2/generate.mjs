// Original 4×4 byte patterns; no source artwork or external assets. Requires the official Khronos KTX CLI 4.4.2.
// Run: KTX=/path/to/ktx node test/fixtures/native-ktx2/generate.mjs
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
const output = fileURLToPath(new URL('.', import.meta.url)),
    kt = process.env.KTX || 'ktx',
    temp = mkdtempSync(join(tmpdir(), 'air-ktx-fixtures-'));
function create(name, format, bytes, shape = {}, block = 1) {
    const layers = shape.layers ?? 1,
        faces = shape.cube ? 6 : 1,
        levels = shape.levels ?? 1;
    const args = ['create', '--raw', '--format', format, '--width', '4', '--height', '4', '--levels', String(levels)];
    if (shape.cube) args.push('--cubemap');
    if (shape.layers) args.push('--layers', String(layers));
    if (shape.depth) args.push('--depth', String(shape.depth));
    let index = 0;
    for (let m = 0; m < levels; m++)
        for (let layer = 0; layer < layers; layer++)
            for (let f = 0; f < faces; f++)
                for (let z = 0; z < Math.max(1, (shape.depth ?? 1) >> m); z++) {
                    const side = Math.max(1, 4 >> m),
                        length = Math.ceil(side / block) ** 2 * bytes,
                        buf = Buffer.alloc(length);
                    for (let i = 0; i < buf.length; i++)
                        buf[i] = (31 + m * 61 + layer * 91 + f * 19 + z * 47 + i * 3) & 255;
                    // Original BC5 constant endpoints 128,129 in both channels. A 0 index decodes to first endpoint.
                    if (format === 'BC5_UNORM_BLOCK') {
                        buf.fill(0);
                        buf[0] = buf[1] = 128;
                        buf[8] = buf[9] = 129;
                    }
                    if (format.includes('SFLOAT') && !format.includes('BLOCK')) {
                        for (let i = 0; i < length; i += bytes / 4) {
                            if (bytes === 8) buf.writeUInt16LE(0x3800, i);
                            else buf.writeFloatLE(0.5, i);
                        }
                    }
                    const file = join(temp, 'image-' + index++);
                    writeFileSync(file, buf);
                    args.push(file);
                }
    const dst = join(output, name + '.ktx2');
    execFileSync(kt, [...args, dst], { stdio: 'inherit' });
    execFileSync(kt, ['validate', dst], { stdio: 'inherit' });
}
try {
    for (const [name, format, bytes] of [
        ['rgba', 'R8G8B8A8_UNORM', 4],
        ['srgb', 'R8G8B8A8_SRGB', 4],
        ['half', 'R16G16B16A16_SFLOAT', 8],
        ['float', 'R32G32B32A32_SFLOAT', 16],
    ])
        create(name, format, bytes, { levels: 2 });
    create('array', 'R8G8B8A8_UNORM', 4, { layers: 2, levels: 2 });
    create('cube', 'R8G8B8A8_UNORM', 4, { cube: true, levels: 2 });
    create('volume', 'R8G8B8A8_UNORM', 4, { depth: 2, levels: 2 });
    const formats = [
        'BC1_RGB_UNORM',
        'BC1_RGB_SRGB',
        'BC1_RGBA_UNORM',
        'BC1_RGBA_SRGB',
        'BC2_UNORM',
        'BC2_SRGB',
        'BC3_UNORM',
        'BC3_SRGB',
        'BC4_UNORM',
        'BC4_SNORM',
        'BC5_UNORM',
        'BC5_SNORM',
        'BC6H_UFLOAT',
        'BC6H_SFLOAT',
        'BC7_UNORM',
        'BC7_SRGB',
        'ASTC_4x4_UNORM',
    ];
    for (const format of formats)
        create(
            format.toLowerCase(),
            format + '_BLOCK',
            format.startsWith('BC1_') || format.startsWith('BC4_') ? 8 : 16,
            { levels: 2 },
            4,
        );
} finally {
    rmSync(temp, { recursive: true, force: true });
}
