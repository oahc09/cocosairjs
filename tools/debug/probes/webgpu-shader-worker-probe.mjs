/* Independent Node worker experiment using the exact pinned translator assets.
 * This is not a browser Worker integration or asynchronous GPU pipeline compilation.
 */
import { Worker } from 'node:worker_threads';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const base = resolve(dirname(fileURLToPath(import.meta.url)), '../../../vendor/webgpu');
const bootstrap = `
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
async function makeTranslator(base) {
    globalThis.require = createRequire(join(base, 'worker-probe.cjs'));
    globalThis.__dirname = base;
    const manifest = JSON.parse(readFileSync(join(base, 'manifest.json'), 'utf8'));
    async function load(name) {
        const js = readFileSync(join(base, name + '.js'));
        const bytes = readFileSync(join(base, name + '.wasm'));
        for (const [file, data] of [[name + '.js', js], [name + '.wasm', bytes]]) {
            if (createHash('sha256').update(data).digest('hex') !== manifest.files[file].sha256) throw Error('asset hash mismatch: ' + file);
        }
        const module = await import('data:text/javascript;base64,' + js.toString('base64'));
        return await new Promise((resolve, reject) => Promise.resolve(module.default({
            wasmPath: join(base, name + '.wasm'),
            instantiateWasm(imports, receive) {
                WebAssembly.instantiate(bytes, imports).then(result => receive(result.instance)).catch(reject);
                return {};
            }
        })).then(resolve, reject));
    }
    const [glslang, twgsl] = await Promise.all([load('glslang'), load('twgsl')]);
    return (source, stage) => {
        const spirv = glslang.compileGLSL(source, stage, false, '1.3');
        const wgsl = twgsl.convertSpirV2WGSL(spirv);
        if (!wgsl) throw Error('Empty WGSL');
        return createHash('sha256').update(wgsl).digest('hex');
    };
}
`;
const workerCode =
    bootstrap +
    `
import { parentPort, workerData } from 'node:worker_threads';
try {
    const translate = await makeTranslator(workerData.base);
    parentPort.postMessage({ ready: true });
    parentPort.on('message', ({ id, variants }) => {
        try {
            parentPort.postMessage({ id, hashes: variants.map(v => translate(v.source, v.stage)) });
        } catch (error) {
            parentPort.postMessage({ id, error: String(error) });
        }
    });
} catch (error) { parentPort.postMessage({ error: String(error) }); }
`;
const worker = new Worker(new URL('data:text/javascript;base64,' + Buffer.from(workerCode).toString('base64')), {
    workerData: { base },
});
const wait = (id, ms = 60000) =>
    new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            off();
            reject(Error('timeout ' + id));
        }, ms);
        const off = () => {
            clearTimeout(timer);
            worker.off('message', on);
            worker.off('error', err);
        };
        const err = (error) => {
            off();
            reject(error);
        };
        const on = (message) => {
            if ((message.error && !('id' in message)) || (id === undefined && message.ready) || message.id === id) {
                off();
                if (message.error) reject(Error(message.error));
                else resolve(message);
            }
        };
        worker.on('message', on);
        worker.on('error', err);
    });
let id = 0;
async function runWorker(variants) {
    const req = ++id;
    const pending = wait(req);
    worker.postMessage({ id: req, variants });
    return (await pending).hashes;
}
try {
    await wait(undefined);
    const main = await import(
        'data:text/javascript;base64,' + Buffer.from(bootstrap + '\nexport { makeTranslator };').toString('base64')
    );
    const translate = await main.makeTranslator(base);
    const variants = [
        {
            stage: 'fragment',
            source: '#version 450\nlayout(location=0) out vec4 frag;void main(){frag=vec4(0.1,0.2,0.3,1.0);}',
        },
        {
            stage: 'vertex',
            source: '#version 450\nlayout(location=0) in vec3 pos;void main(){gl_Position=vec4(pos,1.0);}',
        },
    ];
    const direct = variants.map((v) => translate(v.source, v.stage));
    const off = await runWorker(variants);
    assert.deepEqual(direct, off);
    console.log(JSON.stringify({ equal: 2, hashes: off }));
    await assert.rejects(runWorker([{ stage: 'fragment', source: '#version 450\nthis is invalid GLSL' }]));
    assert.deepEqual(await runWorker([variants[0]]), [direct[0]]);
    console.log('INVALID_NEGATIVE_RECOVERY_PASS');
} finally {
    await worker.terminate();
}
