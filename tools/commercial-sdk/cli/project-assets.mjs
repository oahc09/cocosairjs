// Explicit project inventory extends the Crystal Trail root entry points without copying a developer workspace.
import fs from 'node:fs';
import path from 'node:path';
import { validateAssetId, supportedAssetId } from './host/local-resource-contract.mjs';
export const entrypoints = ['index.html', 'game.mjs', 'rules.mjs'];
export const descriptor = 'air-assets.json';
const limit = 32 * 1024 * 1024;
export function projectFiles(project) {
    const root = fs.realpathSync(project);
    const file = path.join(root, descriptor);
    let entries = [];
    if (fs.existsSync(file)) {
        const config = JSON.parse(readLocal(root, descriptor).toString('utf8'));
        if (config.schema !== 'air-project-assets-v1' || !Array.isArray(config.assets) || config.assets.length > 4096)
            throw Error('Invalid project asset inventory');
        entries = config.assets;
    }
    const graph = new Map(entrypoints.map((id) => [id, []]));
    const folded = new Set(entrypoints.map((id) => id.toLowerCase()));
    for (const entry of entries) {
        if (
            !entry ||
            typeof entry.id !== 'string' ||
            !entry.id.startsWith('assets/') ||
            !supportedAssetId(entry.id) ||
            folded.has(entry.id.toLowerCase()) ||
            !Array.isArray(entry.dependencies) ||
            entry.dependencies.length > 4096 ||
            new Set(entry.dependencies).size !== entry.dependencies.length ||
            !entry.dependencies.every(validateAssetId)
        )
            throw Error('Invalid or duplicate declared project asset');
        graph.set(entry.id, entry.dependencies);
        folded.add(entry.id.toLowerCase());
    }
    for (const [id, deps] of graph)
        for (const dependency of deps)
            if (!graph.has(dependency)) throw Error('Missing declared dependency: ' + id + ' -> ' + dependency);
    // Kahn's algorithm detects cycles without relying on recursive JS call depth.
    const indegree = new Map([...graph].map(([id, deps]) => [id, deps.length]));
    const edges = new Map([...graph.keys()].map((id) => [id, []]));
    for (const [id, deps] of graph) for (const d of deps) edges.get(d).push(id);
    const ready = [...indegree].filter(([, n]) => n === 0).map(([id]) => id);
    for (let i = 0; i < ready.length; i++)
        for (const v of edges.get(ready[i])) {
            indegree.set(v, indegree.get(v) - 1);
            if (indegree.get(v) === 0) ready.push(v);
        }
    if (ready.length !== graph.size) throw Error('Cyclic declared project dependencies');
    const ids = [...entrypoints, ...[...graph.keys()].filter((id) => !entrypoints.includes(id)).sort()];
    const result = new Map();
    let total = 0;
    for (const id of ids) {
        const bytes = readLocal(root, id);
        total += bytes.length;
        if (total > 128 * 1024 * 1024) throw Error('Project asset budget exceeded');
        result.set(id, bytes);
    }
    return result;
}
function readLocal(root, id) {
    let f = root;
    const parts = id.split('/');
    for (let i = 0; i < parts.length; i++) {
        f = path.join(f, parts[i]);
        const s = fs.lstatSync(f);
        if (s.isSymbolicLink() || (i === parts.length - 1 ? !s.isFile() : !s.isDirectory()))
            throw Error('Not a regular project asset: ' + id);
        if (i === parts.length - 1 && s.size > limit) throw Error('Project asset too large: ' + id);
    }
    const bytes = fs.readFileSync(f);
    if (bytes.length > limit) throw Error('Project asset too large: ' + id);
    return bytes;
}
