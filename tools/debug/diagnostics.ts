/**
 * Optional Code First browser diagnostics. Bundle with cocosair external so the
 * observer shares the application's director, IDs and device. Close after use.
 */
import { Director, MeshRenderer, director, inspectAirMaterial, profiler } from 'cocosair';
import { AgentSessionError, createAgentSession, type AgentSessionOptions } from './agent-session';
import { profileFrames, type FrameProfile, type FrameProfileOptions } from './frame-profiler';
import { attachAirRenderQueueObserver, type AirRenderQueueSnapshot } from './render-queue';

export type { FrameProfile, FrameProfileOptions, FrameSample } from './frame-profiler';

export interface AirFrameBudget {
    targetFPS: number;
    maxDraws?: number;
    maxBufferBytes?: number;
    maxTextureBytes?: number;
}

export interface AirMaterialSlot {
    node: string;
    nodeId: string;
    slot: number;
    name: string;
    effect: string;
    instance: boolean;
    passes: ReturnType<typeof inspectAirMaterial>;
}

/** A budget comparison, not a claim of causal attribution or physical presentation rate. */
export function analyzeAirBudget(report: FrameProfile, budget: AirFrameBudget) {
    if (!(Number.isFinite(budget.targetFPS) && budget.targetFPS > 0)) throw RangeError('Expected a positive targetFPS');
    const frameMs = 1000 / budget.targetFPS;
    const peak = (key: 'draws' | 'bufferBytes' | 'textureBytes') =>
        report.samples.length ? Math.max(...report.samples.map((sample) => sample[key])) : null;
    const compare = (metric: string, value: number | null, limit: number) => {
        if (!Number.isFinite(limit) || limit < 0) throw RangeError('Invalid budget for ' + metric);
        return { metric, value, limit, state: value === null ? 'unavailable' : value > limit ? 'over' : 'within' };
    };
    const checks = [
        compare('frameIntervalP95Ms', report.intervalMs.p95, frameMs),
        compare('cpuP95Ms', report.cpuMs.p95, frameMs),
        compare('gpuP95Ms', report.gpuStatus === 'complete' ? report.gpuMs.p95 : null, frameMs),
    ];
    if (budget.maxDraws !== undefined) checks.push(compare('draws', peak('draws'), budget.maxDraws));
    if (budget.maxTextureBytes !== undefined)
        checks.push(compare('textureBytes', peak('textureBytes'), budget.maxTextureBytes));
    if (budget.maxBufferBytes !== undefined)
        checks.push(compare('bufferBytes', peak('bufferBytes'), budget.maxBufferBytes));
    return { targetFPS: budget.targetFPS, checks, gpuStatus: report.gpuStatus };
}

/** profile() observes the next complete frames. GPU results describe draw work,
 * not present time. exportJSON() includes the last successful profile of the current scene. */
export function createAirDiagnosticsSession(
    options: Pick<AgentSessionOptions, 'app' | 'captureTimeoutMs' | 'errorBufferLimit'>,
) {
    const session = createAgentSession({ ...options, writableScenes: [] });
    const { app } = options;
    const lifetime = new AbortController();
    let running = false;
    let ownsStats = false;
    let lastProfile: (FrameProfile & { sceneId: string }) | null = null;
    function requireOpen() {
        if (lifetime.signal.aborted) throw new AgentSessionError('SESSION_CLOSED', 'Diagnostics session is closed');
    }
    function hide() {
        if (ownsStats) profiler.hideStats();
        ownsStats = false;
    }
    function inspectMaterials() {
        requireOpen();
        const scene = app.getScene();
        if (!scene) throw new AgentSessionError('STALE_TARGET', 'No running scene');
        const rows: AirMaterialSlot[] = [];
        for (const renderer of scene.getComponentsInChildren(MeshRenderer)) {
            for (let slot = 0; slot < renderer.sharedMaterials.length; slot++) {
                // getMaterialInstance would allocate an override and alter the observed scene.
                const material = renderer.getRenderMaterial(slot);
                if (material)
                    rows.push({
                        node: renderer.node.name,
                        nodeId: renderer.node.uuid,
                        slot,
                        name: material.name,
                        effect: material.effectName,
                        instance: material !== renderer.getSharedMaterial(slot),
                        passes: inspectAirMaterial(material),
                    });
            }
        }
        return rows;
    }
    function captureQueues(timeoutMs = 5000) {
        requireOpen();
        if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2147483647)
            throw RangeError('Invalid queue capture timeout');
        const scene = app.getScene();
        if (!scene) throw new AgentSessionError('STALE_TARGET', 'No running scene');
        return new Promise<{ frame: number; cameras: AirRenderQueueSnapshot[] }>((resolve, reject) => {
            const cameras: AirRenderQueueSnapshot[] = [];
            let detach: (() => void) | undefined;
            const start = () => {
                detach = attachAirRenderQueueObserver(director.root, (value) => cameras.push(value));
                director.once(Director.EVENT_END_FRAME, finish);
            };
            const cleanup = () => {
                clearTimeout(deadline);
                lifetime.signal.removeEventListener('abort', cancel);
                director.off(Director.EVENT_BEGIN_FRAME, start);
                director.off(Director.EVENT_END_FRAME, finish);
                detach?.();
            };
            const cancel = () => {
                cleanup();
                reject(new DOMException('Queue capture cancelled', 'AbortError'));
            };
            const finish = () => {
                cleanup();
                if (scene !== app.getScene()) reject(new AgentSessionError('STALE_TARGET', 'Scene replaced'));
                else resolve({ frame: director.getTotalFrames(), cameras });
            };
            const deadline = setTimeout(() => {
                cleanup();
                reject(new DOMException('Queue capture timed out', 'TimeoutError'));
            }, timeoutMs);
            lifetime.signal.addEventListener('abort', cancel, { once: true });
            director.once(Director.EVENT_BEGIN_FRAME, start);
        });
    }
    return {
        inspectScene: session.inspectScene.bind(session),
        inspectNode: session.inspectNode.bind(session),
        inspectAsset: session.inspectAsset.bind(session),
        inspectMaterials,
        captureQueues,
        analyzeBudget(budget: AirFrameBudget) {
            requireOpen();
            if (!lastProfile || lastProfile.sceneId !== session.inspectScene().sceneId)
                throw new AgentSessionError('STALE_TARGET', 'Profile the current scene first');
            return analyzeAirBudget(lastProfile, budget);
        },
        captureFrame: session.captureFrame.bind(session),
        getRuntimeErrors: session.getRuntimeErrors.bind(session),
        show() {
            requireOpen();
            if (!profiler.isShowingStats()) {
                profiler.showStats();
                ownsStats = true;
            }
        },
        hide,
        async profile(settings: FrameProfileOptions = {}) {
            requireOpen();
            if (running) throw new AgentSessionError('INVALID_ARGUMENT', 'A profile is already running');
            running = true;
            try {
                const sceneId = session.inspectScene().sceneId;
                const result = await profileFrames(app, settings, lifetime.signal);
                requireOpen();
                lastProfile = { sceneId, ...result };
                return lastProfile;
            } finally {
                running = false;
            }
        },
        exportJSON() {
            requireOpen();
            const scene = session.inspectScene();
            return JSON.stringify({
                schema: 'air-diagnostics/1',
                scene,
                assets: session.inspectAsset(),
                materials: inspectMaterials(),
                errors: session.getRuntimeErrors(),
                profile: lastProfile?.sceneId === scene.sceneId ? lastProfile : null,
            });
        },
        close() {
            if (lifetime.signal.aborted) return;
            lifetime.abort();
            hide();
            session.close();
            lastProfile = null;
        },
    };
}
