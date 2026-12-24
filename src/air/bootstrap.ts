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
/**
 * Cocos AIR — Agent-first Interactive Runtime.
 *
 * bootstrap: Code First 引擎启动。脱离 Creator / Editor / .scene / Prefab，
 * 仅依赖一个 <canvas>。启动链路复用引擎标准 game.init 流程：
 *   Base(pal/sys/settings) → Infrastructure(gfx/screen/assetManager) → Subsystem → Game init。
 *
 * builtin 材质/效果来自 Air 附带的预编译资产包（builtin-assets/internal/），
 * 经引擎原生 loadBuiltinAssets 流程注册。
 */

import { director, game, Game } from '../cocos/game';
import { DebugMode } from '../cocos/core/platform/debug';
import { AirAppImpl, AIR_VERSION, AIR_REVISION, AIR_BUILD_DATE, AIR_BUILD_NUMBER } from './app';
import type { AirApp, AirAppOptions } from './app';
import { registerBuiltinAirAssets } from './builtin/register';
import { selectPhysicsBackend } from './physics-backend';
import { acquireBox2D3 } from './physics-2d/box2d3';
import type { Box2D3Lease } from './physics-2d/box2d3';
import { createAirPhysicsPreparation } from './physics/preparation';
import { prepareBox3D } from './physics/box3d/prepare';
import type { Box3DPreparedWorld } from './physics/box3d/prepare';
import { attachContextHealth } from './context-health';
import { createAirDiagnostics } from './diagnostics';
import {
    airError,
    requestAirApp,
    airBootstrapRegistry,
    registerAirInitializer,
    AirNormalizedOptions,
    prepareAirContainer,
    validateAirScreenMode,
} from './app-config';
import { view } from '../cocos/ui/view';
import { screenAdapter } from 'pal/screen-adapter';
import { settings, SettingsCategory } from '../cocos/core/settings';
import { configureWebGPUAssets } from './bootstrap-webgpu';
import { deviceManager } from '../cocos/gfx/device-manager';
import { VERSION } from '../cocos/core/global-exports';

export type { AirApp, AirAppOptions } from './app';

/**
 * @en Structured startup-failure diagnostic attached to the rejected error as
 * `error.airDiagnostic`, logged via console.error, mirrored to
 * `canvas.dataset.airStartupError` (`stage:code`) and dispatched as a
 * `cocosair:startup-error` CustomEvent on the canvas (when resolvable) and
 * window. Hosts that forget to catch the createAirApp promise still get a
 * visible, machine-readable reason instead of a silent blank/green canvas.
 * @zh 启动失败的结构化诊断：挂在被拒绝的 error.airDiagnostic 上，经
 * console.error 输出，同步写入 canvas.dataset.airStartupError（stage:code），
 * 并在 canvas（可解析时）与 window 上派发 cocosair:startup-error 事件。
 * 宿主即使忘记 catch createAirApp 的 Promise，也能拿到可见、可机读的失败原因，
 * 而不是静默的空白/绿屏画布。
 */
export interface AirStartupDiagnostic {
    /** Failing stage: admission | physics-prep | canvas-dom | context-health | game-init | post-init. */
    readonly stage: string;
    /** Stable error code when the failure carries one, otherwise 'AIR_E_STARTUP'. */
    readonly code: string;
    readonly message: string;
    readonly renderer: string;
    readonly canvas: Readonly<{ width: number; height: number; clientWidth: number; clientHeight: number }> | null;
    /** Whether the WebGL2RenderingContext constructor exists (null outside a browser). */
    readonly webgl2: boolean | null;
    readonly userAgent: string | null;
    /** One-line next step for the most common failure classes. */
    readonly hint: string;
}

let startupStage = 'admission';

function startupHint(stage: string, code: string): string {
    if (code === 'WEBGL2_REQUIRED')
        return 'WebGL 2 is unavailable: check browser/GPU support, hardware acceleration, and embedded-webview limits.';
    if (code === 'WEBGPU_UNSUPPORTED')
        return 'WebGPU was explicitly requested but is unavailable; there is no silent fallback to WebGL2.';
    if (code.startsWith('AIR_E_CANVAS'))
        return 'Check the canvas element/selector and that no other element uses id "GameCanvas".';
    if (code === 'AIR_E_CONTAINER_CONFLICT' || code === 'AIR_E_SCREEN_CONFIG_CONFLICT')
        return 'Fix the host container/screen configuration conflict named in the message, then reload.';
    if (stage === 'game-init')
        return 'Engine initialization failed; the first console error above this diagnostic usually names the root cause.';
    return 'See the error code/message; startup did not complete and no scene was started.';
}

function reportStartupFailure(options: AirAppOptions, error: unknown): void {
    try {
        const err = (error ?? {}) as { code?: unknown; message?: unknown; airDiagnostic?: unknown };
        if (err.airDiagnostic) return;
        const code = typeof err.code === 'string' && err.code ? err.code : 'AIR_E_STARTUP';
        let canvas: HTMLCanvasElement | null = null;
        if (typeof document !== 'undefined') {
            const raw = (options as AirAppOptions | undefined)?.canvas;
            canvas =
                raw instanceof HTMLCanvasElement
                    ? raw
                    : typeof raw === 'string'
                      ? document.querySelector<HTMLCanvasElement>(raw)
                      : null;
        }
        const diagnostic: AirStartupDiagnostic = Object.freeze({
            stage: startupStage,
            code,
            message: typeof err.message === 'string' ? err.message : String(error),
            renderer: options?.renderer ?? 'webgl2',
            canvas: canvas
                ? Object.freeze({
                      width: canvas.width,
                      height: canvas.height,
                      clientWidth: canvas.clientWidth,
                      clientHeight: canvas.clientHeight,
                  })
                : null,
            webgl2:
                typeof window === 'undefined' ? null : typeof globalThis.WebGL2RenderingContext !== 'undefined',
            userAgent: typeof navigator === 'undefined' ? null : navigator.userAgent,
            hint: startupHint(startupStage, code),
        });
        if (error && typeof error === 'object') {
            Object.assign(error as object, { airDiagnostic: diagnostic });
        }
        console.error(
            `[Cocos AIR] startup failed stage=${diagnostic.stage} code=${code}: ${diagnostic.message} Hint: ${diagnostic.hint}`,
            diagnostic,
        );
        if (canvas) {
            canvas.dataset.airStartupError = `${diagnostic.stage}:${code}`;
            canvas.dispatchEvent(new CustomEvent('cocosair:startup-error', { detail: diagnostic, bubbles: true }));
        } else if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('cocosair:startup-error', { detail: diagnostic }));
        }
    } catch {
        // Diagnostics must never mask the original startup failure.
    }
}

/** Prepare native wrappers and first-frame dimensions before the explicit PAL bind. */
function ensureCanvasDOM(canvas: HTMLCanvasElement, options: AirNormalizedOptions): void {
    const hostFrame = prepareAirContainer(options);
    // 焦点合同：可聚焦（PAL 的 mousedown/touchstart 回调会 canvas.focus()）；用户显式设置的 tabIndex 不改写。
    if (canvas.tabIndex < 0) {
        canvas.tabIndex = 0;
    }
    if (document.body && !canvas.parentElement) {
        const frame = document.createElement('div');
        frame.id = 'GameDiv';
        const container = document.createElement('div');
        container.id = 'Cocos3dGameContainer';
        frame.appendChild(container);
        container.appendChild(canvas);
        document.body.appendChild(frame);

        const style = document.createElement('style');
        style.textContent = [
            'html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; }',
            '#GameDiv { width: 100%; height: 100%; position: relative; }',
            '#Cocos3dGameContainer { width: 100%; height: 100%; }',
            '#Cocos3dGameContainer canvas { width: 100%; height: 100%; display: block; outline: none; }',
            '#Cocos3dGameContainer canvas:focus-visible { outline: 2px solid rgba(64,148,235,0.8); }',
        ].join('\n');
        document.head.appendChild(style);
    }
    // 画布绘图缓冲必须匹配窗口尺寸（屏幕适配器只在窗口变化时触发，初始尺寸需在此设定）。
    // W06（GAP-W6-1 修复，2026-09-28）：与 resize 链对齐——上游 screen-adapter 的 windowSize
    // 为 CSS×有效 DPR，而此处此前只写 CSS 像素，导致高 DPR 设备首帧半分辨率（直到首次窗口
    // 变化）。公式与 src/pal/screen-adapter/web/screen-adapter.js 的 devicePixelRatio getter
    // 同源（__CCDPR_CAP__ 上限，默认 2）；DPR=1 时数值与旧行为逐位一致（dpr=1 证据链不受影响）。
    const dprCapRaw = Number((globalThis as { __CCDPR_CAP__?: unknown }).__CCDPR_CAP__);
    const dprCap = Number.isFinite(dprCapRaw) && dprCapRaw > 0 ? dprCapRaw : 2;
    const effDpr = Math.min(window.devicePixelRatio ?? 1, dprCap);
    const bufW = Math.round((hostFrame?.clientWidth ?? window.innerWidth) * effDpr);
    const bufH = Math.round((hostFrame?.clientHeight ?? window.innerHeight) * effDpr);
    if (canvas.width !== bufW || canvas.height !== bufH) {
        canvas.width = bufW;
        canvas.height = bufH;
    }
}

/**
 * @en Create a Cocos AIR application on the given canvas.
 * @zh 在指定 canvas 上创建 Cocos AIR 应用。canvas 支持元素或 CSS selector 字符串。
 *
 * @example
 * ```ts
 * import { createAirApp, Scene } from 'cocosair';
 *
 * const app = await createAirApp({ canvas: '#GameCanvas' }); // 或 canvas 元素
 * app.run(new Scene('Main'));
 * app.getScene(); // → Scene | null
 * ```
 */
export function createAirApp(options: AirAppOptions): Promise<AirApp> {
    const maximum = settings.querySettings<number>(SettingsCategory.SCREEN, 'maxDevicePixelRatio');
    if (maximum != null && (typeof maximum !== 'number' || !Number.isFinite(maximum) || maximum < 1)) {
        return Promise.reject(new RangeError('screen.maxDevicePixelRatio must be a finite number >= 1.'));
    }
    // Explicit AIR caps retain their positive-fraction contract and take precedence.
    // Resolve the upstream startup setting before admission and first-frame sizing.
    const resolved = options.pixelRatioCap == null && maximum != null
        ? { ...options, pixelRatioCap: maximum } : options;
    startupStage = 'admission';
    const promise = requestAirApp(resolved, () => initializeAirApp);
    void promise.catch((error: unknown) => {
        reportStartupFailure(resolved, error);
    });
    return promise;
}

/**
 * Set the active app's presentation density relative to its normal, capped DPR.
 * [0.25, 1], inclusive. Pass 1 to restore full resolution. CSS size and design
 * resolution are unchanged. This is not a post-process shading scale.
 */
export function setAirRenderScale(app: AirApp, scale: number): void {
    if (!Number.isFinite(scale) || scale < 0.25 || scale > 1)
        throw new RangeError('Render scale must be a finite number in [0.25, 1].');
    const owner = airBootstrapRegistry();
    if (owner.status !== 'ready' || owner.app !== app || owner.options?.canvas !== app.canvas)
        throw airError('AIR_E_RENDER_SCALE_OWNER', 'Render scale requires the active app in this document.');
    const root = director.root;
    // View uses Root.resize, which broadcasts to every on-screen swapchain.
    // Never resize a second on-screen target implicitly. Offscreen windows are not affected.
    if (owner.options.renderMode === 3 || !root?.mainWindow?.swapchain
        || root.windows.some((w) => w !== root.mainWindow && w.swapchain))
        throw airError('AIR_E_RENDER_SCALE_TARGET', 'Render scale requires a single main presentation swapchain.');
    const health = app.contextHealth.snapshot();
    if (health.state !== 'healthy' || health.isContextLost)
        throw airError('AIR_E_RENDER_SCALE_CONTEXT', 'Render scale requires a healthy rendering context.');
    screenAdapter.setAirRenderScale(app.canvas, scale);
}

async function initializeAirApp(options: AirNormalizedOptions): Promise<AirApp> {
    const canvas = options.canvas;
    const preparation = createAirPhysicsPreparation();
    let twoD: Box2D3Lease | undefined;
    let threeD: Box3DPreparedWorld | undefined;
    let contextHealth: ReturnType<typeof attachContextHealth> | undefined;
    let diagnostics: ReturnType<typeof createAirDiagnostics> | undefined;
    const cleanup = (label: string, action: () => void): void => {
        try {
            action();
        } catch (error) {
            preparation.recordCleanupError(label, error);
        }
    };
    // The PRE event is synchronous: all asynchronous preparation has already completed.
    const selectBackend = (): void => {
        if (options.physics === 'box3d') threeD!.select();
        selectPhysicsBackend(options.physics);
        twoD?.select();
    };
    try {
        startupStage = 'physics-prep';
        // Transaction boundary deliberately precedes the very first backend await.
        if (options.physics2D === 'box2d-v3-wasm') {
            twoD = await acquireBox2D3({
                assetBaseUrl: options.box2d3AssetBaseUrl,
                subStepCount: options.box2d3SubStepCount,
            });
            preparation.own('box2d-v3-wasm', 'application-lease', () => twoD!.dispose());
        }
        if (options.physics === 'box3d') threeD = await prepareBox3D(options.physicsOptions.box3d, preparation);
        if (options.renderer === 'webgpu') configureWebGPUAssets(options.webgpuAssetBaseUrl);
        const exactFit = settings.querySettings(SettingsCategory.SCREEN, 'exactFitScreen');
        validateAirScreenMode(options.screenMode, exactFit);
        startupStage = 'canvas-dom';
        ensureCanvasDOM(canvas, options);
        (screenAdapter as unknown as { bindCanvas: () => void }).bindCanvas();
        startupStage = 'context-health';
        contextHealth = attachContextHealth(canvas, options.contextLoss);
        diagnostics = createAirDiagnostics(options.diagnostics ?? 'errors');
        game.once(Game.EVENT_PRE_SUBSYSTEM_INIT, selectBackend);
        game.once(Game.EVENT_POST_SUBSYSTEM_INIT, registerBuiltinAirAssets);
        startupStage = 'game-init';
        await game.init({
            debugMode: options.diagnostics === 'warnings' ? DebugMode.WARN : DebugMode.ERROR,
            settingsPath: '',
            overrideSettings: {
                rendering: { renderMode: options.renderMode },
                ...(options.screenMode !== undefined
                    ? { screen: { exactFitScreen: options.screenMode === 'window' } }
                    : {}),
            },
        });
        if (options.renderer === 'webgpu') {
            const device = deviceManager.gfxDevice as typeof deviceManager.gfxDevice & { nativeDevice: GPUDevice };
            contextHealth.watchWebGPUDevice(device.nativeDevice);
        }
        startupStage = 'post-init';
        if (options.designResolution) {
            const { width, height, policy } = options.designResolution;
            view.setDesignResolutionSize(width, height, policy);
        }
        // Startup identity stays visible even when engine diagnostics only report errors.
        console.info(
            `[Cocos AIR] v${AIR_VERSION} (r${AIR_REVISION}) | Cocos Engine v${VERSION}` +
                ` | Build ${AIR_BUILD_DATE} #${AIR_BUILD_NUMBER}`,
        );
        preparation.prepared();
        return new AirAppImpl(canvas, contextHealth, diagnostics, preparation);
    } catch (error) {
        preparation.failed(error);
        await preparation.dispose();
        cleanup('layout-observer', () =>
            (screenAdapter as unknown as { destroyLayoutObserver?: () => void }).destroyLayoutObserver?.(),
        );
        cleanup('context-health', () => contextHealth?.destroy());
        cleanup('diagnostics', () => diagnostics?.destroy());
        throw error;
    } finally {
        cleanup('pre-subsystem-listener', () => game.off(Game.EVENT_PRE_SUBSYSTEM_INIT, selectBackend));
        cleanup('post-subsystem-listener', () => game.off(Game.EVENT_POST_SUBSYSTEM_INIT, registerBuiltinAirAssets));
        airBootstrapRegistry().physicsPreparation = preparation.diagnostics();
    }
}

// Registration is engine-local; no canvas, wrapper or input listener is bound here.
registerAirInitializer(initializeAirApp);
