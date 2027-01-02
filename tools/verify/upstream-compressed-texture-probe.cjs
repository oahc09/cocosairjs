// Exercises production format metadata against actual, advertised WebGL2 block formats.
// No SDK, readback, throughput, or hardware qualification is implied by a successful upload.
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const { chromium } = require('playwright');
const root = path.join(__dirname, '../..');
async function run() {
    const result = await esbuild.build({
        stdin: {
            contents:
                "import {Format, FormatSize, formatAlignment} from './src/cocos/gfx/base/define'; window.blockLayout = name => ({size:FormatSize(Format[name],4,4,1), block:formatAlignment(Format[name])});",
            resolveDir: root,
        },
        bundle: true,
        write: false,
        platform: 'browser',
        alias: { 'internal:constants': path.join(root, 'test/stubs/internal-constants.ts') },
        plugins: process.env.REFERENCE_DEFINE
            ? [
                  {
                      name: 'exact-reference',
                      setup(b) {
                          b.onLoad({ filter: /[/\\]gfx[/\\]base[/\\]define\.ts$/ }, (args) => ({
                              contents: fs.readFileSync(process.env.REFERENCE_DEFINE, 'utf8'),
                              loader: 'ts',
                              resolveDir: path.dirname(args.path),
                          }));
                      },
                  },
              ]
            : [],
    });
    const browser = await chromium.launch({
        executablePath: process.env.CHROMIUM_PATH || undefined,
        args:
            process.env.SOFTWARE_GPU === '1'
                ? [
                      '--use-gl=angle',
                      '--use-angle=swiftshader',
                      '--enable-unsafe-swiftshader',
                      '--ignore-gpu-blocklist',
                      '--in-process-gpu',
                  ]
                : [],
    });
    try {
        const page = await browser.newPage();
        await page.addScriptTag({ content: result.outputFiles[0].text });
        const receipt = await page.evaluate(() => {
            const gl = document.createElement('canvas').getContext('webgl2');
            if (!gl) throw Error('WebGL2 unavailable');
            const rows = [];
            const groups = {
                EXT_texture_compression_rgtc: {
                    BC4: 'COMPRESSED_RED_RGTC1_EXT',
                    BC4_SNORM: 'COMPRESSED_SIGNED_RED_RGTC1_EXT',
                    BC5: 'COMPRESSED_RED_GREEN_RGTC2_EXT',
                    BC5_SNORM: 'COMPRESSED_SIGNED_RED_GREEN_RGTC2_EXT',
                },
                WEBGL_compressed_texture_etc: {
                    ETC2_RGB8_A1: 'COMPRESSED_RGB8_PUNCHTHROUGH_ALPHA1_ETC2',
                    ETC2_SRGB8_A1: 'COMPRESSED_SRGB8_PUNCHTHROUGH_ALPHA1_ETC2',
                    ETC2_RGBA8: 'COMPRESSED_RGBA8_ETC2_EAC',
                    ETC2_SRGB8_A8: 'COMPRESSED_SRGB8_ALPHA8_ETC2_EAC',
                },
            };
            for (const [ext, formats] of Object.entries(groups)) {
                const constants = gl.getExtension(ext);
                for (const [name, key] of Object.entries(formats)) {
                    const layout = window.blockLayout(name);
                    if (!constants) {
                        rows.push({ name, layout, supported: false });
                        continue;
                    }
                    const fmt = constants[key];
                    if (typeof fmt !== 'number') throw Error('Missing advertised enum: ' + key);
                    const tex = gl.createTexture();
                    gl.bindTexture(gl.TEXTURE_2D, tex);
                    gl.compressedTexImage2D(gl.TEXTURE_2D, 0, fmt, 4, 4, 0, new Uint8Array(layout.size));
                    rows.push({ name, layout, supported: true, error: gl.getError() });
                    gl.deleteTexture(tex);
                }
            }
            const debug = gl.getExtension('WEBGL_debug_renderer_info');
            return {
                renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
                rows,
            };
        });
        receipt.browser = browser.version();
        console.log(JSON.stringify(receipt, null, 2));
        if (!receipt.rows.some((r) => r.supported) || receipt.rows.some((r) => r.supported && r.error !== 0))
            process.exitCode = 1;
    } finally {
        await browser.close();
    }
}
run().catch((e) => {
    console.error(e);
    process.exitCode = 1;
});
