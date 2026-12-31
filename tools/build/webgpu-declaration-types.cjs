const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const ts = require('typescript');

const names = ['GPUTexture', 'GPUTextureView', 'GPUDevice'];
const output = 'cocosair.webgpu.d.ts';
// The source file is the actual vendored WebGPU API used by the engine compiler.
// Its DOM augmentations belong only to the engine build; never install them
// globally in a consumer, where an official WebGPU type library may be loaded.
const globalDOM = new Set(['HTMLCanvasElement', 'OffscreenCanvas', 'HTMLVideoElement', 'Navigator', 'WorkerNavigator']);
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');

function normalize(root, main) {
    const source = fs.readFileSync(path.join(root, 'src/@types/webGPU.d.ts'), 'utf8');
    const ast = ts.createSourceFile('webGPU.d.ts', source, ts.ScriptTarget.Latest, true);
    if (ast.parseDiagnostics.length) throw new Error('Invalid vendored WebGPU declaration AST');
    const actual = new Set(ast.statements.filter(ts.isInterfaceDeclaration).map((st) => st.name.text));
    if (names.some((n) => !actual.has(n))) throw new Error('Vendored WebGPU native interfaces missing');
    const mainAst = ts.createSourceFile('cocosair.module.d.ts', main, ts.ScriptTarget.Latest, true);
    const referenced = new Set();
    function walk(node) {
        if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName) && /^GPU/.test(node.typeName.text)) {
            referenced.add(node.typeName.text);
        }
        ts.forEachChild(node, walk);
    }
    walk(mainAst);
    if ([...referenced].some((n) => !names.includes(n))) {
        throw new Error('New unresolved native WebGPU declaration reference: ' + [...referenced].filter((n) => !names.includes(n)).join(', '));
    }
    // Retain the complete existing native WebGPU contract and provenance text,
    // except engine-only DOM interface augmentations. The result is an ordinary
    // external module, not a second global @webgpu/types declaration.
    let body = source;
    for (const st of [...ast.statements].reverse()) {
        if (ts.isInterfaceDeclaration(st) && globalDOM.has(st.name.text)) {
            body = body.slice(0, st.getStart(ast)) + body.slice(st.end);
        }
    }
    const fallback = '// Generated module-scoped native WebGPU types from src/@types/webGPU.d.ts.\n' + body.trimEnd()
        + '\n\nexport type { ' + names.join(', ') + ' };\n';
    const prefix = '// Native WebGPU parameters use the consumer\'s official global constructor types when present; otherwise use the packaged module-scoped engine contract.\n'
        + 'import type { ' + names.map((n) => `${n} as AirBundled${n}`).join(', ') + " } from './cocosair.webgpu.js';\n"
        + names.map((n) => `type ${n} = typeof globalThis extends { ${n}: { prototype: infer Native } } ? Native : AirBundled${n};`).join('\n') + '\n';
    fs.writeFileSync(path.join(root, 'build', output), fallback);
    return { text: prefix + main, receipt: { source: 'src/@types/webGPU.d.ts', sourceSha256: sha(source), output: 'build/' + output,
        outputSha256: sha(fallback), nativeReferences: [...referenced].sort(), mode: 'module-fallback-prefer-consumer-global' } };
}
module.exports = { normalize };
