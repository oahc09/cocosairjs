/** WebGPU periodic height field. Input is unshifted, row-major [real, imaginary] pairs. */
export interface WaveField {
    readonly size: number;
    readonly height: GPUTexture;
    readonly normal: GPUTexture;
    /** Submits to the supplied device queue. Resolution confirms validation, not GPU completion. */
    update(spectrum: Float32Array | GPUBuffer): Promise<void>;
    dispose(): void;
}

function kernel(n: number, spacing: number) {
    // One row per workgroup. Bit-reversed input and in-place radix-2 butterflies
    // produce natural order. Transposition lets both dimensions use this same kernel.
    return `
const N: u32 = ${n}u;
const HALF: u32 = N / 2u;
@group(0) @binding(0) var<storage, read> src: array<vec2f>;
@group(0) @binding(1) var<storage, read_write> dst: array<vec2f>;
@group(0) @binding(2) var heightOut: texture_storage_2d<r32float, write>;
@group(0) @binding(3) var normalOut: texture_storage_2d<rgba32float, write>;
@group(0) @binding(4) var<storage, read> twiddles: array<vec2f>;
var<workgroup> row: array<vec2f, N>;

@compute @workgroup_size(${n / 2})
fn inverse(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) lane: u32) {
    let y = group.x;
    row[lane] = src[y * N + (reverseBits(lane) >> ${32 - Math.log2(n)}u)];
    row[lane + HALF] = src[y * N + (reverseBits(lane + HALF) >> ${32 - Math.log2(n)}u)];
    workgroupBarrier();
    for (var stride = 1u; stride < N; stride *= 2u) {
        let offset = lane % stride;
        let lo = (lane / stride) * (2u * stride) + offset;
        let hi = lo + stride;
        let w = twiddles[offset * (HALF / stride)];
        let a = row[lo];
        let b = row[hi];
        let wb = vec2f(w.x * b.x - w.y * b.y, w.y * b.x + w.x * b.y);
        row[lo] = a + wb;
        row[hi] = a - wb;
        workgroupBarrier();
    }
    dst[lane * N + y] = row[lane] / f32(N);
    dst[(lane + HALF) * N + y] = row[lane + HALF] / f32(N);
}

fn heightAt(p: vec2u) -> f32 {
    return src[(p.y % N) * N + (p.x % N)].x;
}
@compute @workgroup_size(8,8)
fn surface(@builtin(global_invocation_id) gid: vec3u) {
    let p = gid.xy;
    if (any(p >= vec2u(N))) { return; }
    let sample = src[p.y * N + p.x];
    let dx = heightAt(p + vec2u(1,0)) - heightAt(p + vec2u(N-1u,0));
    let dz = heightAt(p + vec2u(0,1)) - heightAt(p + vec2u(0,N-1u));
    let normal = normalize(vec3f(-dx, ${(2 * spacing).toExponential()}, -dz));
    textureStore(heightOut, vec2i(p), vec4f(sample.x, 0.0, 0.0, 1.0));
    textureStore(normalOut, vec2i(p), vec4f(normal, sample.y));
}`;
}

export async function createWaveField(
    device: GPUDevice,
    { size = 128, cellSize = 1 }: { size?: number; cellSize?: number } = {},
): Promise<WaveField> {
    const limits = device.limits;
    const bytes = size * size * 8;
    if (!Number.isSafeInteger(size) || size < 2 || size > limits.maxTextureDimension2D || size & (size - 1))
        throw RangeError('size must be a power of two within the 2D texture limit');
    if (!Number.isFinite(cellSize) || cellSize < 1e-12 || cellSize > 1e12)
        throw RangeError('cellSize must be within [1e-12,1e12]');
    if (
        bytes > limits.maxBufferSize ||
        bytes > limits.maxStorageBufferBindingSize ||
        size > limits.maxComputeWorkgroupsPerDimension ||
        size * 8 > limits.maxComputeWorkgroupStorageSize ||
        size / 2 > Math.min(limits.maxComputeWorkgroupSizeX, limits.maxComputeInvocationsPerWorkgroup)
    )
        throw RangeError('Wave field exceeds the WebGPU compute or storage limits');

    const module = device.createShaderModule({ label: 'Wave IFFT', code: kernel(size, cellSize) });
    const pipeline = (entryPoint: string) =>
        device.createComputePipelineAsync({
            layout: 'auto',
            compute: { module, entryPoint },
        });
    const [inverse, surface] = await Promise.all([pipeline('inverse'), pipeline('surface')]);
    const owned: (GPUTexture | GPUBuffer)[] = [];
    const dispose = () => {
        for (const resource of owned.splice(0)) resource.destroy();
    };
    const buffer = (length = bytes) => {
        const b = device.createBuffer({ size: length, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
        owned.push(b);
        return b;
    };
    const texture = (format: GPUTextureFormat) => {
        const t = device.createTexture({
            format,
            size: [size, size],
            usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
        });
        owned.push(t);
        return t;
    };
    try {
        device.pushErrorScope('out-of-memory');
        device.pushErrorScope('validation');
        let errors;
        let input: GPUBuffer, scratch: GPUBuffer, height: GPUTexture, normal: GPUTexture;
        let rows: GPUBindGroup, columns: GPUBindGroup, output: GPUBindGroup;
        try {
            input = buffer();
            scratch = buffer();
            // Use the same rounded factors on every backend. Shader trigonometric
            // approximations can accumulate visible phase error across stages.
            const factors = new Float32Array(size);
            for (let i = 0; i < size / 2; i++) {
                const angle = (2 * Math.PI * i) / size;
                factors[2 * i] = Math.cos(angle);
                factors[2 * i + 1] = Math.sin(angle);
            }
            const twiddles = buffer(factors.byteLength);
            device.queue.writeBuffer(twiddles, 0, factors);
            height = texture('r32float');
            normal = texture('rgba32float');
            const pair = (source: GPUBuffer, destination: GPUBuffer) =>
                device.createBindGroup({
                    layout: inverse.getBindGroupLayout(0),
                    entries: [
                        { binding: 0, resource: { buffer: source } },
                        { binding: 1, resource: { buffer: destination } },
                        { binding: 4, resource: { buffer: twiddles } },
                    ],
                });
            rows = pair(input, scratch);
            columns = pair(scratch, input);
            output = device.createBindGroup({
                layout: surface.getBindGroupLayout(0),
                entries: [
                    { binding: 0, resource: { buffer: input } },
                    { binding: 2, resource: height.createView() },
                    { binding: 3, resource: normal.createView() },
                ],
            });
        } finally {
            errors = Promise.all([device.popErrorScope(), device.popErrorScope()]);
        }
        for (const error of await errors) if (error) throw Error(error.message);
        return {
            size,
            height,
            normal,
            dispose,
            async update(spectrum) {
                if (!owned.length) throw Error('Wave field disposed');
                const encoder = device.createCommandEncoder({ label: 'Wave spectrum to height and normal' });
                device.pushErrorScope('validation');
                let validation;
                try {
                    if (spectrum instanceof Float32Array) {
                        if (spectrum.byteLength !== bytes || !spectrum.every(Number.isFinite))
                            throw RangeError('Expected size² finite complex pairs');
                        device.queue.writeBuffer(input, 0, spectrum);
                    } else {
                        if (
                            spectrum.size !== bytes ||
                            !(spectrum.usage & GPUBufferUsage.COPY_SRC) ||
                            spectrum.mapState !== 'unmapped'
                        )
                            throw Error('Expected an unmapped size² complex COPY_SRC buffer');
                        encoder.copyBufferToBuffer(spectrum, 0, input, 0, bytes);
                    }
                    const pass = encoder.beginComputePass();
                    pass.setPipeline(inverse);
                    pass.setBindGroup(0, rows);
                    pass.dispatchWorkgroups(size);
                    pass.setBindGroup(0, columns);
                    pass.dispatchWorkgroups(size);
                    pass.setPipeline(surface);
                    pass.setBindGroup(0, output);
                    pass.dispatchWorkgroups(Math.ceil(size / 8), Math.ceil(size / 8));
                    pass.end();
                    device.queue.submit([encoder.finish()]);
                } finally {
                    validation = device.popErrorScope();
                }
                const error = await validation;
                if (error) throw Error(error.message);
            },
        };
    } catch (error) {
        dispose();
        throw error;
    }
}
