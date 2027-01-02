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
/** Browser counterpart of performance-axes.cjs. Keep queries asynchronous and bounded. */
export class DrawTimer {
    readonly reasons = new Set<string>();
    private readonly extension: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
    private active: WebGLQuery | null = null;
    private readonly pending = new Map<WebGLQuery, (duration: number) => void>();

    constructor(private readonly gl: WebGL2RenderingContext | undefined) {
        this.extension = gl?.getExtension('EXT_disjoint_timer_query_webgl2') ?? null;
        if (!this.extension) this.reasons.add('timer-feature-unavailable');
    }

    begin() {
        const { gl, extension } = this;
        if (!gl || !extension || !this.poll()) return;
        if (gl.getQuery(extension.TIME_ELAPSED_EXT, gl.CURRENT_QUERY)) {
            this.reasons.add('overlapping-query');
            return;
        }
        if (this.pending.size >= 64) {
            this.reasons.add('query-capacity-exhausted');
            return;
        }
        this.active = gl.createQuery();
        if (this.active) gl.beginQuery(extension.TIME_ELAPSED_EXT, this.active);
        else this.reasons.add('query-allocation-failed');
    }

    end(record: (duration: number) => void) {
        const { gl, extension, active } = this;
        if (!gl || !extension || !active) return;
        if (gl.isContextLost() || gl.getQuery(extension.TIME_ELAPSED_EXT, gl.CURRENT_QUERY) !== active) {
            this.reasons.add('query-interrupted');
            this.dispose();
            return;
        }
        gl.endQuery(extension.TIME_ELAPSED_EXT);
        this.pending.set(active, record);
        this.active = null;
    }

    poll(): boolean {
        const { gl, extension } = this;
        if (!gl || !extension) return false;
        if (gl.isContextLost() || gl.getParameter(extension.GPU_DISJOINT_EXT)) {
            this.reasons.add(gl.isContextLost() ? 'context-lost' : 'timer-disjoint');
            this.dispose();
            return false;
        }
        for (const [query, record] of this.pending) {
            if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) continue;
            const ns = gl.getQueryParameter(query, gl.QUERY_RESULT);
            if (Number.isFinite(ns) && ns >= 0) record(ns / 1e6);
            else this.reasons.add('invalid-query-result');
            this.pending.delete(query);
            gl.deleteQuery(query);
        }
        return true;
    }

    get waiting() {
        return this.pending.size > 0;
    }

    dispose() {
        const { gl, extension, active } = this;
        if (gl && extension && !gl.isContextLost()) {
            if (active) {
                if (gl.getQuery(extension.TIME_ELAPSED_EXT, gl.CURRENT_QUERY) === active)
                    gl.endQuery(extension.TIME_ELAPSED_EXT);
                gl.deleteQuery(active);
            }
            for (const query of this.pending.keys()) gl.deleteQuery(query);
        }
        this.active = null;
        this.pending.clear();
    }
}
