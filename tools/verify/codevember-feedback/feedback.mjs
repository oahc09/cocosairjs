// Local fixture adapter, not a new public engine API. State is an owned RGBA8 texture pair.
import * as C from 'cocosair';
const WRITE_LAYER = 1 << 15;
const SHOW_LAYER = 1 << 16;
let series = 0;
const PRELUDE = `
precision highp int;
const int N = 96;
ivec2 cell(vec2 uv) { return clamp(ivec2(uv * float(N)), ivec2(0), ivec2(N - 1)); }
ivec2 clampCell(ivec2 p) { return clamp(p, ivec2(0), ivec2(N - 1)); }
uint fieldHash(ivec2 p, uint seed) {
    uint h = uint(p.x) * 1597334677u ^ uint(p.y) * 3812015801u ^ seed * 2654435761u;
    h ^= h >> 16u; h *= 2246822519u; h ^= h >> 13u; h *= 3266489917u;
    return h ^ (h >> 16u);
}
`;
export const SIZE = 96;
export function createFeedback(scene, simulation, display) {
    const serial = ++series;
    const clean = [];
    const sceneNodes = [];
    let disposed = false;
    let index = -1,
        step = 0,
        seed = 37,
        submittedWrite = 0,
        submittedShow = 0,
        lastSequence = [];
    let detach = null,
        dropIn = null,
        dropOut = null;

    function ownNode(label, layer, z = 0) {
        const n = new C.Node(label);
        n.layer = layer;
        n.setPosition(0, 0, z);
        scene.addChild(n);
        sceneNodes.push(n);
        return n;
    }
    function camera(label, visibility, priority, z) {
        const c = ownNode(label, visibility, z).addComponent(C.Camera);
        c.projection = C.Camera.ProjectionType.ORTHO;
        c.visibility = visibility;
        c.orthoHeight = 1;
        c.near = 0.1;
        c.far = 10;
        c.priority = priority;
        c.clearFlags = C.Camera.ClearFlag.SOLID_COLOR;
        c.clearColor = new C.Color(0, 0, 0, 255);
        return c;
    }
    function newMaterial(mesh, label, layer, body, sampler) {
        const fx = C.createAirScreenEffect({
            name: `feedback-${serial}-${label}`,
            body: PRELUDE + body,
            constants: ['params'],
            samplers: [sampler],
        });
        fx.addRef();
        clean.push(() => {
            fx.decRef(false);
            fx.destroy();
        });
        const mat = new C.Material();
        mat.initialize({ effectAsset: fx });
        mat.addRef();
        clean.push(() => {
            mat.decRef(false);
            mat.destroy();
        });
        const mr = ownNode(label, layer).addComponent(C.MeshRenderer);
        mr.mesh = mesh;
        mr.setSharedMaterial(mat, 0);
        return mat;
    }
    function disconnect() {
        dropIn?.();
        dropOut?.();
        detach?.();
        dropIn = dropOut = detach = null;
    }
    function destroyNodes() {
        for (const n of sceneNodes) {
            n.active = false;
            n.destroy();
        }
    }
    function release() {
        if (disposed) return;
        disposed = true;
        disconnect();
        destroyNodes();
        for (const fn of clean.reverse()) fn();
    }
    try {
        const mesh = C.utils.createMesh(
            {
                positions: [-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0],
                uvs: [0, 0, 1, 0, 0, 1, 1, 1],
                indices: [0, 1, 2, 1, 3, 2],
            },
            undefined,
            { calculateBounds: true },
        );
        mesh.addRef();
        clean.push(() => {
            mesh.decRef(false);
            mesh.destroy();
        });
        const writer = camera('compute camera', WRITE_LAYER, 0, 3);
        const presenter = camera('presentation camera', SHOW_LAYER, 1, 3);
        writer.enabled = false;
        const mk = (label) =>
            C.createAirRenderTarget({
                name: `feedback-${serial}-${label}`,
                width: SIZE,
                height: SIZE,
                colorFormat: 'rgba8',
                depthFormat: 'none',
                samples: 1,
                filter: 'nearest',
            });
        const a = mk('a');
        clean.push(() => a.dispose());
        const b = mk('b');
        clean.push(() => b.dispose());
        const targets = [a, b];
        const write = newMaterial(mesh, 'write', WRITE_LAYER, simulation, 'previousField');
        const show = newMaterial(mesh, 'show', SHOW_LAYER, display, 'updatedField');
        const events = C.director.root.pipelineEvent;
        function count(cam) {
            if (cam === writer.camera) {
                submittedWrite++;
                lastSequence.push('write');
            }
            if (cam === presenter.camera) {
                submittedShow++;
                lastSequence.push('present');
            }
        }
        events.on(C.PipelineEventType.RENDER_CAMERA_END, count);
        clean.push(() => events.off(C.PipelineEventType.RENDER_CAMERA_END, count));
        const alive = () => {
            if (disposed) throw Error('feedback disposed');
        };
        return {
            // A frame is explicitly armed. After the authoritative draw returns call settle()
            // so later draws (pause, capture, resize) cannot accidentally advance history.
            arm({ mode, action = 1, resetSeed, wrongHistory = false }) {
                alive();
                if (writer.enabled) throw Error('feedback frame already armed');
                const reset = resetSeed !== undefined;
                if (reset ? !Number.isInteger(resetSeed) || resetSeed < 0 || resetSeed > 65535 : index < 0) {
                    throw Error('invalid reset seed or uninitialized history');
                }
                if (
                    !Number.isInteger(mode) ||
                    mode < 0 ||
                    mode > 2 ||
                    !Number.isInteger(action) ||
                    action < 0 ||
                    action > 1
                )
                    throw Error('invalid feedback controls');
                if (reset) {
                    seed = resetSeed;
                    step = 0;
                }
                const next = 1 - Math.max(index, 0);
                const old = 1 - next;
                disconnect();
                detach = targets[next].attachCamera(writer);
                dropIn = targets[old].bindColor(write, 'previousField');
                // The named mutant uses old history for presentation only. It is intentionally not
                // exposed by production code; the verifier checks that that frame is one step stale.
                dropOut = targets[wrongHistory ? old : next].bindColor(show, 'updatedField');
                write.setProperty('params', new C.Vec4(seed, reset ? 1 : 0, mode, action));
                show.setProperty('params', new C.Vec4(mode, 0, 0, 0));
                index = next;
                if (!reset) step++;
                lastSequence = [];
                writer.enabled = true;
            },
            settle() {
                alive();
                writer.enabled = false;
            },
            clearSequence() {
                lastSequence = [];
            },
            // Readback is never used by arm/settle or presentation. It is an explicit witness.
            read() {
                alive();
                if (index < 0 || writer.enabled) throw Error('feedback must be settled before verification');
                return targets[index].readColor();
            },
            info() {
                return {
                    serial,
                    seed,
                    step,
                    index,
                    disposed,
                    submittedWrite,
                    submittedShow,
                    sequence: [...lastSequence],
                    targets: targets.map(({ info }) => ({
                        disposed: info.disposed,
                        width: info.width,
                        height: info.height,
                    })),
                };
            },
            dispose: release,
        };
    } catch (e) {
        release();
        throw e;
    }
}
