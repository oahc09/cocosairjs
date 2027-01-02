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

import { warnID } from '../../core/platform/debug';
import { Buffer } from '../base/buffer';

import {
    BufferUsageBit,
    IndirectBuffer,
    BufferSource,
    BufferInfo,
    BufferViewInfo,
} from '../base/define';
import { WebGPUDeviceManager } from './define';
import type { WebGPUDevice } from './webgpu-device';
import { assertWebGPUDeviceActive, assertWebGPUResourceUsesIdle } from '../../../air/rendering/webgpu-resource-lifetime';
import {
    WebGPUCmdFuncCreateBuffer,
    WebGPUCmdFuncDestroyBuffer,
    WebGPUCmdFuncResizeBuffer,
    WebGPUCmdFuncUpdateBuffer,
} from './webgpu-commands';
import { IWebGPUGPUBuffer as IWebGPUBuffer } from './webgpu-gpu-objects';

export class WebGPUBuffer extends Buffer {
    get gpuBuffer (): IWebGPUBuffer {
        return this._gpuBuffer!;
    }

    private _gpuBuffer: IWebGPUBuffer | null = null;
    private _indirectBuffer: IndirectBuffer | null = null;
    private _owner: WebGPUDevice | null = null;
    private _nativeOwner: GPUDevice | null = null;
    private _hasChange: boolean = false;
    get hasChange (): boolean {
        return this._hasChange;
    }
    public resetChange (): void {
        this._hasChange = false;
    }
    public initialize (info: Readonly<BufferInfo> | Readonly<BufferViewInfo>): void {
        if ('buffer' in info) { // buffer view
            // validate: webGPU buffer offset must be 256 bytes aligned
            // which can be guaranteed by WebGPUDevice::uboOffsetAligned
            this._isBufferView = true;

            const buffer = info.buffer as WebGPUBuffer;

            this._usage = buffer.usage;
            this._memUsage = buffer.memUsage;
            this._size = this._stride = Math.ceil(info.range / 4.0) * 4;
            this._count = 1;
            this._flags = buffer.flags;

            // A view owns no native allocation. Resolve through its parent every
            // time so even an input assembler/descriptor holding this metadata
            // observes the current native backing after a storage replacement.
            const relativeOffset = info.offset;
            const viewSize = this._size;
            let viewRecord: IWebGPUBuffer | undefined;
            const resolveParent = (): IWebGPUBuffer => {
                if (viewRecord && this._gpuBuffer !== viewRecord) throw new Error('WEBGPU_BUFFER_VIEW_INVALID');
                const parent = buffer.gpuBuffer;
                if (!parent?.gpuBuffer) throw new Error('WEBGPU_BUFFER_VIEW_PARENT_INVALID');
                if (!Number.isSafeInteger(relativeOffset) || relativeOffset < 0
                    || !Number.isSafeInteger(viewSize) || viewSize <= 0
                    || relativeOffset + viewSize > parent.size) {
                    throw new Error('WEBGPU_BUFFER_VIEW_RANGE');
                }
                return parent;
            };
            resolveParent();
            this._gpuBuffer = viewRecord = {
                usage: this._usage,
                memUsage: this._memUsage,
                size: this._size,
                stride: this._stride,
                buffer: null,
                get indirects () { return resolveParent().indirects; },
                get gpuTarget () { return resolveParent().gpuTarget; },
                get gpuBuffer () { return resolveParent().gpuBuffer; },
                get gpuOffset () { return resolveParent().gpuOffset + relativeOffset; },
                flags: this._flags,
                drawIndirectByIndex: false,
            };
        } else { // native buffer
            this._usage = info.usage;
            this._memUsage = info.memUsage;
            this._size = Math.ceil(info.size / 4.0) * 4;
            this._stride = Math.max(info.stride || this._size, 1);
            this._count = this._size / this._stride;
            this._flags = info.flags;

            if (this._usage & BufferUsageBit.INDIRECT) {
                this._indirectBuffer = new IndirectBuffer();
            }

            this._gpuBuffer = {
                usage: this._usage,
                memUsage: this._memUsage,
                size: this._size,
                stride: this._stride,
                buffer: null,
                indirects: [],
                gpuTarget: 0,
                flags: this._flags,
                gpuBuffer: null,
                gpuOffset: 0,
                drawIndirectByIndex: false,
            };

            if (info.usage & BufferUsageBit.INDIRECT) {
                this._gpuBuffer.indirects = this._indirectBuffer!.drawInfos;
            }
            const device = WebGPUDeviceManager.instance;
            const native = assertWebGPUDeviceActive(device);
            WebGPUCmdFuncCreateBuffer(device, this._gpuBuffer);
            this._owner = device;
            this._nativeOwner = native;

            device.memoryStatus.bufferSize += this._size;
        }
    }

    public destroy (): void {
        if (this._gpuBuffer) {
            if (!this._isBufferView && this._owner && this._nativeOwner) {
                WebGPUCmdFuncDestroyBuffer(this._owner, this._gpuBuffer, this._nativeOwner);
                this._owner.memoryStatus.bufferSize -= this._size;
            }
            this._hasChange = true;
            this._gpuBuffer = null;
            this._owner = null;
            this._nativeOwner = null;
        }
    }

    public resize (size: number): void {
        if (this._isBufferView) {
            warnID(16379);
            return;
        }

        const oldSize = this._size;
        if (oldSize === size) { return; }

        if (this._gpuBuffer) {
            const device = this.ownerDevice();
            WebGPUCmdFuncResizeBuffer(device, this._gpuBuffer, size);
            device.memoryStatus.bufferSize += size - oldSize;
        }
        this._size = size;
        this._count = size / this._stride;
        this._hasChange = true;
    }

    private ownerDevice (): WebGPUDevice {
        const owner = this._owner;
        if (!owner || !this._nativeOwner || assertWebGPUDeviceActive(owner) !== this._nativeOwner) {
            throw new Error('WEBGPU_BUFFER_OWNER_INVALID');
        }
        return owner;
    }

    /**
     * Queue a native-to-native copy, without a CPU shadow. For growth allocate the
     * replacement explicitly, copy the retained prefix, rebuild bindings and destroy
     * the old buffer after its last submitted use. Views and host-managed indirect
     * commands are excluded; their metadata does not track native-byte copies.
     */
    public copyFrom (source: Buffer, byteCount: number, sourceOffset = 0, destinationOffset = 0): void {
        if (!(source instanceof WebGPUBuffer) || this._isBufferView || source._isBufferView
            || !this._gpuBuffer?.gpuBuffer || !source._gpuBuffer?.gpuBuffer
            || ((this.usage | source.usage) & BufferUsageBit.INDIRECT)) {
            throw new Error('WEBGPU_BUFFER_COPY_RESOURCE');
        }
        const owner = this.ownerDevice();
        if (source.ownerDevice() !== owner || source._nativeOwner !== this._nativeOwner) {
            throw new Error('WEBGPU_BUFFER_COPY_OWNER');
        }
        const native = this._nativeOwner!;
        const src = source._gpuBuffer.gpuBuffer;
        const dst = this._gpuBuffer.gpuBuffer;
        if (src === dst) throw new Error('WEBGPU_BUFFER_COPY_ALIAS');
        if (!(source._gpuBuffer.gpuTarget & GPUBufferUsage.COPY_SRC)
            || !(this._gpuBuffer.gpuTarget & GPUBufferUsage.COPY_DST)) {
            throw new Error('WEBGPU_BUFFER_COPY_USAGE');
        }
        if (![byteCount, sourceOffset, destinationOffset].every(value => Number.isSafeInteger(value)
            && value >= 0 && value % 4 === 0)
            || byteCount === 0 || byteCount > source.size - sourceOffset || byteCount > this.size - destinationOffset
            || byteCount > src.size - sourceOffset || byteCount > dst.size - destinationOffset) {
            throw new Error('WEBGPU_BUFFER_COPY_RANGE');
        }
        assertWebGPUResourceUsesIdle(native);
        const encoder = native.createCommandEncoder();
        encoder.copyBufferToBuffer(src, sourceOffset, dst, destinationOffset, byteCount);
        native.queue.submit([encoder.finish()]);
        this._hasChange = true;
    }

    public update (buffer: BufferSource, size?: number, offset = 0): void {
        if (this._isBufferView) {
            warnID(16380);
            return;
        }

        const indirectCommands = (this._usage & BufferUsageBit.INDIRECT) && (buffer as IndirectBuffer).drawInfos;
        let buffSize: number;
        if (size !== undefined) {
            buffSize = size;
        } else if (indirectCommands) {
            buffSize = 0;
        } else {
            buffSize = (buffer as ArrayBuffer).byteLength;
        }
        if (!indirectCommands && (!Number.isSafeInteger(offset) || offset < 0 || offset % 4
            || (size !== undefined && (!Number.isSafeInteger(size) || size < 0 || size % 4)))) {
            throw new Error('WEBGPU_BUFFER_UPDATE_RANGE');
        }
        // Implicit byte uploads may still pad their allocation tail.
        buffSize = Math.ceil(buffSize / 4.0) * 4;
        if (!indirectCommands && !Number.isSafeInteger(offset + buffSize)) {
            throw new Error('WEBGPU_BUFFER_UPDATE_RANGE');
        }
        if (this.size < offset + buffSize) {
            this.resize(offset + buffSize);
        }
        const device = this.ownerDevice();

        WebGPUCmdFuncUpdateBuffer(
            device,
            this._gpuBuffer!,
            buffer,
            offset,
            buffSize,
        );
        this._hasChange = true;
    }
}
