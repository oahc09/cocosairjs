// Browser only: normal same-origin ES module assets, no dynamic code or data URL.
const base = new URL('../../../../build/webgpu/', import.meta.url);
const asset = (name) => new URL(name, base).href;
export async function sha256(bytes) {
    const data = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (x) =>
        x.toString(16).padStart(2, '0'),
    ).join('');
}
async function fetchAsset(name) {
    const response = await fetch(asset(name), { cache: 'no-store' });
    if (!response.ok) throw Error(name + ': HTTP ' + response.status);
    return response;
}
export async function makeTranslator() {
    const manifest = await (await fetchAsset('manifest.json')).json();
    async function checked(name) {
        const bytes = await (await fetchAsset(name)).arrayBuffer();
        if (bytes.byteLength !== manifest.files[name].bytes || (await sha256(bytes)) !== manifest.files[name].sha256)
            throw Error('Asset mismatch: ' + name);
        return bytes;
    }
    async function load(name) {
        const [, binary] = await Promise.all([checked(name + '.js'), checked(name + '.wasm')]);
        const module = await import(asset(name + '.js'));
        return new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(Error('Translator init timeout: ' + name)), 30000);
            const finish = (fn) => (value) => {
                clearTimeout(timeout);
                fn(value);
            };
            try {
                Promise.resolve(
                    module.default({
                        wasmPath: asset(name + '.wasm'),
                        instantiateWasm(imports, receive) {
                            WebAssembly.instantiate(binary, imports)
                                .then((result) => receive(result.instance))
                                .catch(finish(reject));
                            return {};
                        },
                    }),
                ).then(finish(resolve), finish(reject));
            } catch (error) {
                finish(reject)(error);
            }
        });
    }
    const [glslang, twgsl] = await Promise.all([load('glslang'), load('twgsl')]);
    return async ({ source, stage }) => {
        const spirv = glslang.compileGLSL(source, stage, false, '1.3');
        const wgsl = twgsl.convertSpirV2WGSL(spirv);
        if (typeof wgsl !== 'string' || !wgsl) throw Error('Empty WGSL');
        return { stage, spirv: await sha256(spirv), wgsl: await sha256(wgsl) };
    };
}
