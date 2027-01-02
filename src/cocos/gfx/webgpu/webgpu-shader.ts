/*
 Copyright (c) 2024 Xiamen Yaji Software Co., Ltd.

 https://www.cocos.com/

 Permission is hereby granted, free of charge, to any person obtaining a copy
 of this software and associated documentation files (the "Software"), to deal
 in the Software without restriction, including without limitation the rights to
 use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
 of the Software, and to permit persons to whom the Software is furnished to do so,
 subject to the following conditions:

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

import { Shader } from '../base/shader';
import { WebGPUCmdFuncCreateGPUShader, WebGPUCmdFuncDestroyShader } from './webgpu-commands';
import { IWebGPUGPUShader, IWebGPUGPUShaderStage } from './webgpu-gpu-objects';
import { Attribute, ShaderInfo, ShaderStageFlagBit } from '../base/define';
import { WebGPUDeviceManager } from './define';

/** The cross-language built-in template may list its legacy emulated vertex ID
 * attribute even when GLSL4 uses the native vertex index. Do not bind that
 * inactive (often location 16) metadata on WebGPU. Explicit user attributes
 * and native WGSL declarations remain untouched. */
export function webGPUShaderAttributes (info: Readonly<ShaderInfo>): Attribute[] {
    const vertex = info.stages.find((stage) => stage.stage === ShaderStageFlagBit.VERTEX);
    const builtinID = vertex && vertex.wgslEntryPoint === undefined
        && /\bgl_VertexIndex\b/.test(vertex.source) && !/\ba_vertexId\b/.test(vertex.source);
    return builtinID ? info.attributes.filter((attribute) => attribute.name !== 'a_vertexId') : info.attributes;
}

/** Compiler-produced GLSL-to-WGSL uses direct attributed parameters.
 * Inactive offline metadata is not an input of that exact compiled vertex
 * entry point. Keep unknown/struct forms and explicit native WGSL unchanged. */
export function filterTranslatedWebGPUAttributes(attributes: Attribute[], source: string): Attribute[] {
    const entry = /@vertex\s+fn\s+\w+\s*\(/.exec(source);
    if (!entry) return attributes;
    let end = entry.index + entry[0].length;
    const start = end;
    let depth = 1;
    for (; end < source.length && depth; ++end) {
        if (source[end] === '(') ++depth;
        else if (source[end] === ')') --depth;
    }
    if (depth) return attributes;
    const parameters = source.slice(start, end - 1);
    // A WGSL attribute may itself contain commas, for example
    // @interpolate(flat, either), and may precede or follow @location.
    // Split only complete parameters; keep malformed interfaces intact.
    const params: string[] = [];
    let parens = 0;
    let generics = 0;
    let paramStart = 0;
    for (let i = 0; i < parameters.length; ++i) {
        const char = parameters[i];
        if (char === '(') ++parens;
        else if (char === ')') --parens;
        else if (char === '<') ++generics;
        else if (char === '>') --generics;
        else if (char === ',' && parens === 0 && generics === 0) {
            const param = parameters.slice(paramStart, i).trim();
            if (!param) return attributes;
            params.push(param);
            paramStart = i + 1;
        }
        if (parens < 0 || generics < 0) return attributes;
    }
    if (parens !== 0 || generics !== 0) return attributes;
    const last = parameters.slice(paramStart).trim();
    if (last) params.push(last);

    const locations = new Set<number>();
    for (const param of params) {
        let remaining = param;
        const decorators = new Set<string>();
        let location: number | undefined;
        let builtin = false;
        while (remaining.startsWith('@')) {
            const annotation = /^@(\w+)\s*\(\s*([^()]*)\s*\)\s*/.exec(remaining);
            if (!annotation) return attributes;
            const name = annotation[1];
            const argument = annotation[2].trim();
            if (decorators.has(name)) return attributes;
            decorators.add(name);
            if (name === 'location' && /^\d+$/.test(argument)) {
                location = Number(argument);
                if (!Number.isSafeInteger(location)) return attributes;
            } else if (name === 'builtin' && /^\w+$/.test(argument)) {
                builtin = true;
            } else if (name === 'interpolate'
                && /^(?:perspective|linear|flat)(?:\s*,\s*(?:center|centroid|sample|first|either))?$/.test(argument)) {
                // Tint decorates integer vertex inputs with @interpolate(flat).
            } else {
                // Unknown decorator or nonliteral expression: do not guess.
                return attributes;
            }
            remaining = remaining.slice(annotation[0].length);
        }
        // Only an explicit builtin or location parameter can establish the
        // exact input interface. Unattributed structs remain conservative.
        if (!/^\w+\s*:\s*\S/.test(remaining) || builtin === (location !== undefined)) return attributes;
        if (location !== undefined) {
            if (locations.has(location)) return attributes;
            locations.add(location);
        }
    }
    if ([...locations].some(location => !attributes.some(attribute => attribute.location === location))) return attributes;
    return attributes.filter(attribute => locations.has(attribute.location));
}

export class WebGPUShader extends Shader {
    get gpuShader (): IWebGPUGPUShader {
        return this._gpuShader!;
    }

    private _gpuShader: IWebGPUGPUShader | null = null;

    public initialize (info: Readonly<ShaderInfo>): void {
        this._name = info.name;
        this._stages = info.stages;
        this._attributes = webGPUShaderAttributes(info);
        this._blocks = info.blocks;
        this._samplers = info.samplers;
        const stageSize = info.stages.length;
        this._gpuShader = {
            name: info.name,
            blocks: info.blocks.slice(),
            samplers: info.samplers,

            gpuStages: new Array<IWebGPUGPUShaderStage>(stageSize),
            gpuProgram: null,
            gpuInputs: [],
            gpuUniforms: [],
            gpuBlocks: [],
            gpuSamplers: [],
            bindings: new Map<number, number[]>(),
        };

        for (let i = 0; i < stageSize; ++i) {
            const stage = info.stages[i];
            const resources = [...info.blocks, ...info.buffers, ...info.samplerTextures,
                ...info.samplers, ...info.textures, ...info.images, ...info.subpassInputs];
            // Legacy effects retain offline binding numbers; ShaderInfo contains AIR's actual GFX assignments.
            const source = stage.wgslEntryPoint !== undefined ? stage.source : stage.source.replace(/layout\s*\(([^)]+)\)(\s*(?:(?:readonly|writeonly)\s+)?uniform\s+(?:(?:lowp|mediump|highp)\s+)?(?:[iu]?sampler\w+\s+)?|\s*(?:(?:readonly|writeonly)\s+)?buffer\s+)(\w+)(?=\s*[{;])/g,
                (declaration, layout: string, middle: string, name: string) => {
                    const resource = resources.find((item) => item.name === name);
                    if (!resource) return declaration;
                    const mapped = layout.replace(/set\s*=\s*\d+/, `set = ${resource.set}`)
                        .replace(/binding\s*=\s*\d+/, `binding = ${resource.binding}`).replace(/,\s*/g, ', ');
                    return `layout(${mapped})${middle}${name}`;
                });
            this._gpuShader.gpuStages[i] = {
                type: stage.stage,
                source,
                wgslEntryPoint: stage.wgslEntryPoint,
                gpuShader: null,
                bindings: [],
                attrs: new Map(),
            };
        }
        const device = WebGPUDeviceManager.instance;
        WebGPUCmdFuncCreateGPUShader(device, this._gpuShader);
        const translatedVertex = this._gpuShader.gpuStages.find(stage => stage.type === ShaderStageFlagBit.VERTEX
            && stage.wgslEntryPoint === undefined);
        if (translatedVertex) {
            this._attributes = filterTranslatedWebGPUAttributes(this._attributes, translatedVertex.source);
        }
    }

    public destroy (): void {
        if (!this._gpuShader) {
            return;
        }
        const device = WebGPUDeviceManager.instance;
        WebGPUCmdFuncDestroyShader(device, this._gpuShader);
        this._gpuShader = null;
    }
}
