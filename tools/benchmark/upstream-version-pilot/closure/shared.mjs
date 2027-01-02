export const cases = ['triangle-green', 'triangle-linear', 'quad-opaque', 'quad-mask'];
export const width = 96,
    height = 96;
export function selection() {
    const id = new URLSearchParams(location.search).get('case');
    if (!cases.includes(id)) throw Error('Unknown fixed legal fixture');
    return { id, url: '/assets/' + id + '.gltf' };
}
export function rendererIdentity(gl) {
    const ext = gl.getExtension('WEBGL_debug_renderer_info'),
        errors = [];
    for (let i = 0; i < 16; i++) {
        const e = gl.getError();
        if (!e) break;
        errors.push(e);
    }
    return {
        renderer: gl.getParameter(gl.RENDERER),
        unmasked: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : null,
        version: gl.getParameter(gl.VERSION),
        errors,
    };
}
export function imageReceipt(bottomUp) {
    if (bottomUp.length !== width * height * 4) throw Error('Unexpected native RGBA8 readback length');
    const topDown = new Uint8ClampedArray(bottomUp.length);
    for (let y = 0; y < height; y++)
        topDown.set(bottomUp.subarray((height - 1 - y) * width * 4, (height - y) * width * 4), y * width * 4);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.putImageData(new ImageData(topDown, width, height), 0, 0);
    return { pixels: btoa(String.fromCharCode(...topDown)), png: canvas.toDataURL('image/png').split(',')[1] };
}
export function publish(receipt) {
    window.g01Receipt = receipt;
}
export function fail(error) {
    window.g01Error = error.stack || String(error);
}
