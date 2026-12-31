const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { normalize } = require('./webgpu-declaration-types.cjs');
const root = path.resolve(__dirname, '../..');
const compiler = require.resolve('typescript/bin/tsc');
const source = fs.readFileSync(path.join(root, 'src/@types/webGPU.d.ts'), 'utf8');
const main = 'export declare function texture(): GPUTexture;\nexport declare function view(): GPUTextureView;\nexport declare function device(): GPUDevice;\n';

function fixture(withGlobal) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'air-native-declarations-'));
    try {
        fs.mkdirSync(path.join(dir, 'src/@types'), { recursive: true });
        fs.mkdirSync(path.join(dir, 'build'));
        fs.writeFileSync(path.join(dir, 'src/@types/webGPU.d.ts'), source);
        fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
        const generated = normalize(dir, main);
        assert.deepEqual(generated.receipt.nativeReferences, ['GPUDevice', 'GPUTexture', 'GPUTextureView']);
        const fallback = fs.readFileSync(path.join(dir, 'build/cocosair.webgpu.d.ts'), 'utf8');
        assert(!/^interface (HTMLCanvasElement|OffscreenCanvas|Navigator)\b/m.test(fallback));
        assert(fallback.includes('export type { GPUTexture, GPUTextureView, GPUDevice };'));
        fs.writeFileSync(path.join(dir, 'build/cocosair.module.d.ts'), generated.text);
        const file = path.join(dir, 'consumer.ts');
        fs.writeFileSync(file, `import { texture, view, device } from './build/cocosair.module.js';
const width: number = texture().width;
const limits: number = device().limits.maxTextureDimension2D;
const v = texture().createView();
const suppliedView: typeof v = view();
// @ts-expect-error actual native width, not any
const badWidth: string = texture().width;
// @ts-expect-error actual native device limits, not any
const badLimit: string = device().limits.maxTextureDimension2D;
// @ts-expect-error returned view must not be assignable to string/any
const badView: string = suppliedView;
${withGlobal ? `const t: GPUTexture = texture();
const d: GPUDevice = device();
const marker: 'official' = texture().__testNativeMarker;
void [t,d,marker];` : `// @ts-expect-error module-scoped fallback must not add a global GPUTexture
type GlobalPollution = GPUTexture;`}
void [width,limits,badWidth,badLimit,badView];
`);
        const entries = [file];
        if (withGlobal) {
            const native = path.join(dir, 'official-ambient.d.ts');
            fs.writeFileSync(native, source + "\ninterface GPUTexture { readonly __testNativeMarker: 'official'; }\n");
            entries.push(native);
        }
        const result = spawnSync(process.execPath, [compiler, '--strict', '--noEmit', '--skipLibCheck', '--target', 'ES2022', '--module', 'Node16', '--moduleResolution', 'Node16', ...entries], { encoding: 'utf8' });
        assert.equal(result.status, 0, result.stdout + result.stderr);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('packaged module types make native GPUTexture and GPUDevice strongly typed without ambient globals', () => fixture(false));
test('actual ambient constructor types retain native identity rather than a competing declaration', () => fixture(true));
test('new unresolved native WebGPU names fail declaration generation instead of becoming any', () => {
    assert.throws(() => normalize(root, 'export declare function buffer(): GPUBuffer;'), /New unresolved native WebGPU declaration reference: GPUBuffer/);
});
