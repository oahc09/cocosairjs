/*
 Copyright (c) 2026-2027 oahc09@gmail.com

 Permission is hereby granted, free of charge, to any person obtaining a copy
 of this software and associated documentation files (the "Software"), to deal
 in the Software without restriction, including without limitation the rights
 to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 copies of the Software, and to permit persons to whom the Software is
 furnished to do so, subject to the following conditions:

 The above copyright notice and this permission notice shall be included in
 all copies or substantial portions of the Software.

 THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 THE SOFTWARE.
*/
import { RenderTexture } from '../../cocos/asset/assets/render-texture';
import { TextureBase } from '../../cocos/asset/assets/texture-base';
import { AttachmentView } from './attachment-view';
import { Material } from '../../cocos/asset/assets/material';
import { bindAttachmentTexture } from './attachment-binding';
import { Camera } from '../../cocos/misc/camera-component';
import { director } from '../../cocos/game/director';
import {
    API,
    ColorAttachment,
    DepthStencilAttachment,
    Format,
    FormatFeatureBit,
    RenderPassInfo,
    Filter,
    Rect,
    SampleCount,
    Texture,
    TextureInfo,
    TextureType,
    TextureUsageBit,
    TextureFlagBit,
} from '../../cocos/gfx';
import { PipelineEventType } from '../../cocos/rendering/pipeline-event';
import { WebGL2Device } from '../../cocos/gfx/webgl2/webgl2-device';
import { WebGL2Texture } from '../../cocos/gfx/webgl2/webgl2-texture';
import { WebGL2Framebuffer } from '../../cocos/gfx/webgl2/webgl2-framebuffer';
import { WebGL2CmdFuncBlitFramebuffer } from '../../cocos/gfx/webgl2/webgl2-commands';

export type AirTargetColorFormat = 'rgba8' | 'rgba16f' | 'rgba32f' | 'srgb8-alpha8';
export interface AirRenderTargetOptions {
    name?: string;
    /** Reference backing-pixel dimensions, before scale; not CSS dimensions. */
    width: number;
    height: number;
    scale?: number;
    colorFormat?: AirTargetColorFormat;
    depthFormat?: 'none' | 'depth24-stencil8';
    samples?: 1 | 2 | 4 | 8;
    filter?: 'nearest' | 'linear';
    sampleFallback?: 'error' | 'lower';
    /** Generate a same-frame color pyramid after capture (and after MSAA resolve, if enabled). */
    colorMipmaps?: boolean;
}
export interface AirRenderTargetInfo {
    readonly requested: Readonly<AirRenderTargetOptions>;
    readonly effective: Readonly<{
        colorFormat: AirTargetColorFormat;
        depthFormat: 'none' | 'depth24-stencil8';
        samples: number;
        filter: 'nearest' | 'linear';
        scale: number;
    }>;
    readonly width: number;
    readonly height: number;
    readonly samples: number;
    readonly generation: number;
    readonly framebufferComplete: boolean;
    readonly resolveRequired: boolean;
    readonly disposed: boolean;
    readonly supportedSamples: readonly number[];
    readonly glSamples: number;
    readonly colorMipLevels: number;
}
const formats: Record<AirTargetColorFormat, Format> = {
    rgba8: Format.RGBA8,
    rgba16f: Format.RGBA16F,
    rgba32f: Format.RGBA32F,
    'srgb8-alpha8': Format.SRGB8_A8,
};
function failure(code: string, message: string): never {
    const error = new Error(`[${code}] ${message}`);
    Object.assign(error, { code });
    throw error;
}
function positive(value: number, name: string): number {
    if (!Number.isFinite(value) || value <= 0)
        failure('AIR_E_RENDER_TARGET_SIZE', `${name} must be finite and positive`);
    return value;
}
/** Owns native RenderTextures. WebGL2 legacy camera paths resolve before the next camera samples. */
export class AirRenderTarget {
    private rendering: RenderTexture;
    public get renderTexture(): RenderTexture {
        return this.rendering;
    }
    public readonly texture: TextureBase;
    public readonly depthTexture: TextureBase | null;
    private readonly device: WebGL2Device;
    private requested: Readonly<AirRenderTargetOptions>;
    private effective: AirRenderTargetInfo['effective'];
    private readonly supportedSamples: number[];
    private output: RenderTexture;
    private readonly bindings = new Set<() => void>();
    private readonly rebind = new Set<() => void>();
    private readonly cameras = new Map<Camera, { previous: RenderTexture | null; detach: () => void }>();
    private width = 0;
    private height = 0;
    private generation = 0;
    private disposed = false;
    private glSamples = 0;
    private colorPyramid: { texture: WebGL2Texture; framebuffer: WebGLFramebuffer } | null = null;

    constructor(options: AirRenderTargetOptions) {
        const device = director.root?.device;
        if (!device || device.gfxAPI !== API.WEBGL2)
            failure('AIR_E_RENDER_TARGET_DEVICE', 'await createAirApp(); this target requires WebGL2');
        this.device = device as WebGL2Device;
        if (!options || typeof options !== 'object') failure('AIR_E_RENDER_TARGET_OPTIONS', 'provide target options');
        for (const key of Object.keys(options))
            if (
                ![
                    'name',
                    'width',
                    'height',
                    'scale',
                    'colorFormat',
                    'depthFormat',
                    'samples',
                    'filter',
                    'sampleFallback',
                    'colorMipmaps',
                ].includes(key)
            )
                failure(
                    'AIR_E_RENDER_TARGET_OPTION',
                    `unknown option ${key}; use the explicit colorFormat/depthFormat contract`,
                );
        for (const key of ['colorFormat', 'depthFormat', 'samples', 'filter', 'scale', 'sampleFallback'] as const) {
            if (Object.prototype.hasOwnProperty.call(options, key) && options[key] === undefined)
                failure(
                    'AIR_E_RENDER_TARGET_OPTION',
                    `${key} was explicitly undefined; check the enum/name or omit it to use the default`,
                );
        }
        const colorFormat = options.colorFormat ?? 'rgba8';
        const depthFormat = options.depthFormat ?? 'depth24-stencil8';
        const filter = options.filter ?? 'nearest';
        if ('colorMipmaps' in options && typeof options.colorMipmaps !== 'boolean')
            failure('AIR_E_RENDER_TARGET_OPTION', 'colorMipmaps must be a boolean');
        if (options.colorMipmaps && (filter !== 'linear' || !['rgba8', 'rgba16f'].includes(colorFormat)))
            failure('AIR_E_RENDER_TARGET_MIPS', 'colorMipmaps requires linear sampling and rgba8 or rgba16f');
        const fallback = options.sampleFallback ?? 'error';
        const scale = positive(options.scale ?? 1, 'scale');
        const samples = options.samples ?? 1;
        if (!Object.prototype.hasOwnProperty.call(formats, colorFormat))
            failure('AIR_E_RENDER_TARGET_FORMAT', `unknown colorFormat ${String(colorFormat)}`);
        if (
            !['none', 'depth24-stencil8'].includes(depthFormat) ||
            !['nearest', 'linear'].includes(filter) ||
            !['error', 'lower'].includes(fallback) ||
            ![1, 2, 4, 8].includes(samples)
        )
            failure('AIR_E_RENDER_TARGET_OPTION', 'unsupported depthFormat/filter/sampleFallback/samples');
        const features = device.getFormatFeatures(formats[colorFormat]);
        if (!(features & FormatFeatureBit.RENDER_TARGET) || !(features & FormatFeatureBit.SAMPLED_TEXTURE))
            failure('AIR_E_RENDER_TARGET_FORMAT', `${colorFormat} is not a renderable sampled format on this device`);
        if (filter === 'linear' && !(features & FormatFeatureBit.LINEAR_FILTER))
            failure('AIR_E_RENDER_TARGET_FILTER', `${colorFormat} does not support linear filtering`);
        const gl = this.device.gl;
        const internal = { rgba8: gl.RGBA8, rgba16f: gl.RGBA16F, rgba32f: gl.RGBA32F, 'srgb8-alpha8': gl.SRGB8_ALPHA8 }[
            colorFormat
        ];
        const colorSamples = [
            1,
            ...Array.from(gl.getInternalformatParameter(gl.RENDERBUFFER, internal, gl.SAMPLES) as Int32Array),
        ];
        const depthSamples =
            depthFormat === 'none'
                ? colorSamples
                : [
                      1,
                      ...Array.from(
                          gl.getInternalformatParameter(gl.RENDERBUFFER, gl.DEPTH24_STENCIL8, gl.SAMPLES) as Int32Array,
                      ),
                  ];
        this.supportedSamples = [...new Set(colorSamples.filter((sample) => depthSamples.includes(sample)))].sort(
            (a, b) => a - b,
        );
        const actualSamples = this.supportedSamples.includes(samples)
            ? samples
            : fallback === 'lower'
              ? Math.max(...this.supportedSamples.filter((sample) => sample <= samples))
              : 0;
        if (!actualSamples)
            failure(
                'AIR_E_RENDER_TARGET_SAMPLES',
                `${colorFormat}/${depthFormat} cannot use ${samples} samples; supported=${this.supportedSamples.join(',')}`,
            );
        this.requested = Object.freeze({ ...options });
        this.effective = Object.freeze({ colorFormat, depthFormat, filter, samples: actualSamples, scale });
        this.rendering = new RenderTexture(options.name);
        this.output = this.rendering;
        this.texture = new AttachmentView(() => this.colorGFX(), formats[colorFormat], filter, options.colorMipmaps);
        this.depthTexture =
            depthFormat === 'none' ? null : new AttachmentView(() => this.depthGFX(), Format.DEPTH_STENCIL, 'nearest');
        try {
            this.resize(options.width, options.height);
        } catch (error) {
            this.dispose();
            throw error;
        }
    }
    private alive(): void {
        if (this.disposed) failure('AIR_E_RENDER_TARGET_DISPOSED', 'target has been disposed');
    }
    private colorGFX(): Texture {
        this.alive();
        return this.colorPyramid?.texture ?? this.output.getGFXTexture()!;
    }
    private depthGFX(): Texture {
        this.alive();
        const texture = this.output.window?.framebuffer.depthStencilTexture;
        if (!texture) failure('AIR_E_RENDER_TARGET_DEPTH', 'target has no readable depth attachment');
        return texture;
    }
    public get info(): Readonly<AirRenderTargetInfo> {
        return Object.freeze({
            requested: this.requested,
            effective: this.effective,
            width: this.width,
            height: this.height,
            samples: this.effective.samples,
            generation: this.generation,
            framebufferComplete: !this.disposed,
            resolveRequired: this.effective.samples > 1,
            disposed: this.disposed,
            supportedSamples: Object.freeze([...this.supportedSamples]),
            glSamples: this.glSamples,
            colorMipLevels: this.disposed ? 0 : (this.colorPyramid?.texture.levelCount ?? 1),
        });
    }
    private pass(samples: number): RenderPassInfo {
        const color = new ColorAttachment(formats[this.effective.colorFormat], samples as SampleCount);
        const depth = new DepthStencilAttachment(
            this.effective.depthFormat === 'none' ? Format.UNKNOWN : Format.DEPTH_STENCIL,
            samples as SampleCount,
        );
        return new RenderPassInfo([color], depth);
    }
    private checkFramebuffer(target: RenderTexture): number {
        const gl = this.device.gl;
        const beforeDraw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
        const beforeRead = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
        try {
            const framebuffer = target.window!.framebuffer as WebGL2Framebuffer;
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, framebuffer.getGpuFramebuffer().glFramebuffer);
            if (gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
                failure('AIR_E_RENDER_TARGET_INCOMPLETE', `${this.effective.colorFormat} framebuffer is incomplete`);
            return gl.getParameter(gl.SAMPLES) as number;
        } finally {
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, beforeDraw);
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, beforeRead);
        }
    }
    public resize(baseWidth: number, baseHeight: number, scale = this.effective.scale): void {
        this.alive();
        positive(scale, 'scale');
        const width = Math.max(1, Math.floor(positive(baseWidth, 'width') * scale));
        const height = Math.max(1, Math.floor(positive(baseHeight, 'height') * scale));
        if (width > this.device.capabilities.maxTextureSize || height > this.device.capabilities.maxTextureSize)
            failure('AIR_E_RENDER_TARGET_SIZE', 'scaled dimensions exceed MAX_TEXTURE_SIZE');
        if (width === this.width && height === this.height) {
            if (scale !== this.effective.scale) this.updateScale(baseWidth, baseHeight, scale);
            return;
        }
        const rendering = new RenderTexture(this.requested.name);
        const output =
            this.effective.samples > 1
                ? new RenderTexture(`${this.requested.name || 'AirTarget'} resolved`)
                : rendering;
        let glSamples: number;
        let pyramid: typeof this.colorPyramid = null;
        try {
            rendering.initialize({
                name: this.requested.name,
                width,
                height,
                passInfo: this.pass(this.effective.samples),
            });
            if (output !== rendering) output.initialize({ width, height, passInfo: this.pass(1) });
            glSamples = this.checkFramebuffer(rendering);
            this.checkFramebuffer(output);
            if (this.requested.colorMipmaps) pyramid = this.makeColorPyramid(width, height);
            if (Math.max(1, glSamples) !== this.effective.samples)
                failure(
                    'AIR_E_RENDER_TARGET_SAMPLES',
                    `driver allocated ${glSamples} samples instead of ${this.effective.samples}`,
                );
        } catch (error) {
            if (output !== rendering) output.destroy();
            rendering.destroy();
            throw error;
        }
        const oldPyramid = this.colorPyramid;
        this.colorPyramid = pyramid;
        const oldRendering = this.rendering,
            oldOutput = this.output;
        this.rendering = rendering;
        this.output = output;
        this.glSamples = glSamples;
        if (scale !== this.effective.scale) this.updateScale(baseWidth, baseHeight, scale);
        else this.requested = Object.freeze({ ...this.requested, width: baseWidth, height: baseHeight });
        this.width = width;
        this.height = height;
        ++this.generation;
        (this.texture as AttachmentView).updateSize(width, height);
        (this.depthTexture as AttachmentView | null)?.updateSize(width, height);
        for (const camera of this.cameras.keys()) {
            camera.targetTexture = null;
            camera.targetTexture = this.renderTexture;
        }
        for (const bind of this.rebind) bind();
        if (oldOutput !== oldRendering) oldOutput.destroy();
        oldRendering.destroy();
        this.destroyColorPyramid(oldPyramid);
    }
    private updateScale(width: number, height: number, scale: number): void {
        this.effective = Object.freeze({ ...this.effective, scale });
        this.requested = Object.freeze({ ...this.requested, width, height, scale });
    }
    public attachCamera(camera: Camera, beforeRender?: () => void): () => void {
        this.alive();
        if (this.cameras.has(camera))
            failure('AIR_E_RENDER_TARGET_CAMERA', 'camera is already attached to this target');
        const previous = camera.targetTexture;
        const events = director.root!.pipelineEvent;
        const begin = (native: unknown): void => {
            if (native === camera.camera) beforeRender?.();
        };
        const end = (native: unknown): void => {
            // Avoid synchronizing the GPU on every camera frame. The target and
            // resolve framebuffer were validated at allocation/resize time;
            // explicit resolve() and readColor() still check the GL error.
            if (native === camera.camera) {
                this.resolveInternal(false);
                this.updateColorPyramid();
            }
        };
        camera.targetTexture = this.renderTexture;
        events.on(PipelineEventType.RENDER_CAMERA_BEGIN, begin);
        events.on(PipelineEventType.RENDER_CAMERA_END, end);
        const detach = (): void => {
            if (!this.cameras.delete(camera)) return;
            events.off(PipelineEventType.RENDER_CAMERA_BEGIN, begin);
            events.off(PipelineEventType.RENDER_CAMERA_END, end);
            if (camera.isValid && camera.targetTexture === this.renderTexture) camera.targetTexture = previous;
        };
        this.cameras.set(camera, { previous, detach });
        return detach;
    }
    public resolve(): void {
        this.resolveInternal(true);
        this.updateColorPyramid(true);
    }
    private resolveInternal(checkError: boolean): void {
        this.alive();
        if (this.output === this.renderTexture) return;
        const gl = this.device.gl;
        const oldRead = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
        const oldDraw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
        const scissor = gl.isEnabled(gl.SCISSOR_TEST);
        // Native FRAMEBUFFER binds affect both targets; legacy draws can leave
        // the separate READ cache stale. Seed it from actual GL state before blit.
        const cache = this.device.getStateCache();
        cache.glFramebuffer = oldDraw;
        cache.glReadFramebuffer = oldRead;
        try {
            // Resolve the entire target, not the viewport left by the last camera.
            // Leave the scissor rectangle itself intact so the engine cache stays valid.
            if (scissor) gl.disable(gl.SCISSOR_TEST);
            WebGL2CmdFuncBlitFramebuffer(
                this.device,
                (this.renderTexture.window!.framebuffer as WebGL2Framebuffer).getGpuFramebuffer(),
                (this.output.window!.framebuffer as WebGL2Framebuffer).getGpuFramebuffer(),
                new Rect(0, 0, this.width, this.height),
                new Rect(0, 0, this.width, this.height),
                Filter.POINT,
            );
            if (checkError) {
                const error = gl.getError();
                if (error !== gl.NO_ERROR) failure('AIR_E_RENDER_TARGET_RESOLVE', `resolve failed with GL error ${error}`);
            }
        } finally {
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, oldDraw);
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, oldRead);
            cache.glFramebuffer = oldDraw;
            cache.glReadFramebuffer = oldRead;
            if (scissor) gl.enable(gl.SCISSOR_TEST);
        }
    }
    private makeColorPyramid(width: number, height: number): NonNullable<AirRenderTarget['colorPyramid']> {
        const gl = this.device.gl;
        const draw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
        const tex = this.device.createTexture(new TextureInfo(
            TextureType.TEX2D,
            TextureUsageBit.SAMPLED | TextureUsageBit.COLOR_ATTACHMENT,
            formats[this.effective.colorFormat], width, height, TextureFlagBit.NONE, 1,
            1 + Math.floor(Math.log2(Math.max(width, height))),
        )) as WebGL2Texture;
        const framebuffer = gl.createFramebuffer();
        try {
            if (!framebuffer) failure('AIR_E_RENDER_TARGET_MIPS', 'could not create mip level zero framebuffer');
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, framebuffer);
            gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex.gpuTexture.glTexture, 0);
            if (gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
                failure('AIR_E_RENDER_TARGET_MIPS', 'mip level zero framebuffer is incomplete');
            return { texture: tex, framebuffer };
        } catch (error) {
            if (framebuffer) gl.deleteFramebuffer(framebuffer);
            tex.destroy();
            throw error;
        } finally {
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
        }
    }
    private destroyColorPyramid(pyramid: AirRenderTarget['colorPyramid']): void {
        if (!pyramid) return;
        this.device.gl.deleteFramebuffer(pyramid.framebuffer);
        pyramid.texture.destroy();
    }
    private updateColorPyramid(checkError = false): void {
        const pyramid = this.colorPyramid;
        if (!pyramid) return;
        const gl = this.device.gl;
        const read = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
        const draw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
        const bound = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
        const scissor = gl.isEnabled(gl.SCISSOR_TEST);
        try {
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER,
                (this.output.window!.framebuffer as WebGL2Framebuffer).getGpuFramebuffer().glFramebuffer);
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, pyramid.framebuffer);
            // Blits are clipped by the viewport scissor left by the capture pass.
            if (scissor) gl.disable(gl.SCISSOR_TEST);
            const { width, height } = this;
            gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
            gl.bindTexture(gl.TEXTURE_2D, pyramid.texture.gpuTexture.glTexture);
            if (pyramid.texture.levelCount > 1) gl.generateMipmap(gl.TEXTURE_2D);
            if (checkError) {
                const error = gl.getError();
                if (error !== gl.NO_ERROR) failure('AIR_E_RENDER_TARGET_MIPS', `mip generation failed with GL error ${error}`);
            }
        } finally {
            gl.bindTexture(gl.TEXTURE_2D, bound);
            gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, draw);
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
            if (scissor) gl.enable(gl.SCISSOR_TEST);
        }
    }
    private bind(material: Material, property: string, view: TextureBase, passIdx?: number): () => void {
        this.alive();
        const binding = bindAttachmentTexture(material, property, view, 'AIR_E_RENDER_TARGET_BINDING', passIdx);
        const rebind = binding.rebind;
        this.rebind.add(rebind);
        const unbind = (): void => {
            if (!this.bindings.delete(unbind)) return;
            this.rebind.delete(rebind);
            binding.unbind();
        };
        this.bindings.add(unbind);
        return unbind;
    }
    public bindColor(material: Material, property: string, passIdx?: number): () => void {
        return this.bind(material, property, this.texture, passIdx);
    }
    public bindDepth(material: Material, property: string, passIdx?: number): () => void {
        if (!this.depthTexture) failure('AIR_E_RENDER_TARGET_DEPTH', 'request depth24-stencil8 before binding depth');
        return this.bind(material, property, this.depthTexture, passIdx);
    }
    public readColor(
        region: { x?: number; y?: number; width?: number; height?: number } = {},
    ): Float32Array | Uint8Array {
        this.alive();
        this.resolve();
        const x = region.x ?? 0,
            y = region.y ?? 0,
            width = region.width ?? this.width,
            height = region.height ?? this.height;
        if (
            ![x, y, width, height].every(Number.isInteger) ||
            x < 0 ||
            y < 0 ||
            width < 1 ||
            height < 1 ||
            x + width > this.width ||
            y + height > this.height
        )
            failure('AIR_E_RENDER_TARGET_READ', 'read rectangle must be integral and inside the target');
        const floats = ['rgba16f', 'rgba32f'].includes(this.effective.colorFormat);
        const data = floats ? new Float32Array(width * height * 4) : new Uint8Array(width * height * 4);
        const gl = this.device.gl;
        const previous = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
        // The public readback returns tightly packed pixels regardless of caller GL state.
        const previousPackBuffer = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
        const packState = [
            [gl.PACK_ALIGNMENT, 1],
            [gl.PACK_ROW_LENGTH, 0],
            [gl.PACK_SKIP_ROWS, 0],
            [gl.PACK_SKIP_PIXELS, 0],
        ];
        const previousPackState = packState.map(([pname]) => gl.getParameter(pname) as number);
        try {
            gl.bindFramebuffer(
                gl.READ_FRAMEBUFFER,
                (this.output.window!.framebuffer as WebGL2Framebuffer).getGpuFramebuffer().glFramebuffer,
            );
            gl.readBuffer(gl.COLOR_ATTACHMENT0);
            gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
            for (const [pname, value] of packState) gl.pixelStorei(pname, value);
            gl.readPixels(x, y, width, height, gl.RGBA, floats ? gl.FLOAT : gl.UNSIGNED_BYTE, data);
            const error = gl.getError();
            if (error !== gl.NO_ERROR)
                failure('AIR_E_RENDER_TARGET_READ', `color readback failed with GL error ${error}`);
        } finally {
            packState.forEach(([pname], index) => gl.pixelStorei(pname, previousPackState[index]));
            gl.bindBuffer(gl.PIXEL_PACK_BUFFER, previousPackBuffer);
            gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previous);
        }
        return data;
    }
    public dispose(): void {
        if (this.disposed) return;
        for (const unbind of [...this.bindings]) unbind();
        for (const record of [...this.cameras.values()]) record.detach();
        this.disposed = true;
        this.texture.destroy();
        this.depthTexture?.destroy();
        this.destroyColorPyramid(this.colorPyramid);
        this.colorPyramid = null;
        if (this.output !== this.renderTexture) this.output.destroy();
        this.renderTexture.destroy();
    }
}
export function createAirRenderTarget(options: AirRenderTargetOptions): AirRenderTarget {
    return new AirRenderTarget(options);
}
