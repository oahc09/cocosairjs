// Static trusted input only. Does not execute imported modules.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const ts = require('typescript');
const { inventory, legacy } = require('../migration.cjs');
const matrix = require('./migration-matrix.json');
const pilot = path.resolve(__dirname, '..');
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const diagnostics = (program, file) =>
    program.getSemanticDiagnostics(file).map((d) => {
        const p = file.getLineAndCharacterOfPosition(d.start);
        return {
            code: d.code,
            line: p.line + 1,
            column: p.character + 1,
            message: ts.flattenDiagnosticMessageText(d.messageText, ' '),
        };
    });
function compile(revision, source, id, specifiers) {
    const root = path.join(pilot, 'r' + revision);
    const packageRoot = fs.realpathSync(path.join(root, 'node_modules/three'));
    const file = path.join(root, id + '.mts');
    const options = {
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
        target: ts.ScriptTarget.ES2022,
        noEmit: true,
        allowJs: true,
        checkJs: false,
        types: [],
        skipLibCheck: true,
        maxNodeModuleJsDepth: 2,
    };
    const host = ts.createCompilerHost(options),
        get = host.getSourceFile.bind(host);
    host.getSourceFile = (name, ...args) =>
        name === file
            ? ts.createSourceFile(name, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS)
            : get(name, ...args);
    const program = ts.createProgram([file], options, host),
        sf = program.getSourceFile(file);
    const sources = program.getSourceFiles().filter((s) => s.fileName.includes('/node_modules/three/'));
    // No fallback to root-global three distributions or another pinned reference.
    assert(sources.every((s) => fs.realpathSync(s.fileName).startsWith(packageRoot + path.sep)));
    const resolved = specifiers.map((specifier) => {
        const result = ts.resolveModuleName(
            specifier,
            file,
            options,
            ts.sys,
            undefined,
            undefined,
            ts.ModuleKind.ESNext,
        ).resolvedModule;
        if (!result) return { specifier, found: false };
        const actual = fs.realpathSync(result.resolvedFileName);
        assert(actual.startsWith(packageRoot + path.sep));
        assert.equal(result.packageId.version, '0.' + revision + '.0');
        return {
            specifier,
            found: true,
            source: path.relative(packageRoot, actual),
            sha256: sha(fs.readFileSync(actual)),
            packageVersion: result.packageId.version,
        };
    });
    const syntactic = program.getSyntacticDiagnostics(sf);
    assert.deepEqual(syntactic, []);
    return {
        revision,
        id,
        inputSha256: sha(source),
        diagnostics: diagnostics(program, sf),
        resolved,
        boundSourceCount: sources.length,
        source,
    };
}
const prefixes = matrix.map((row, i) => (i % 2 ? 'three/examples/jsm/' : 'three/addons/'));
const oldSpec = matrix.map((row, i) => prefixes[i] + row.old);
const oldSource = matrix
    .map((row, i) => `import { ${row.symbol} } from '${oldSpec[i]}';`)
    .concat([
        "import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';",
        "import { Color } from 'three';",
        ...matrix.map((row) => `void ${row.symbol};`),
        'void new GLTFLoader(); void new Color(0x00ff00);',
        "const notImport = 'three/addons/postprocessing/SSRPass.js';",
        "// import { SSRPass } from 'three/addons/postprocessing/SSRPass.js';",
    ])
    .join('\n');
assert.deepEqual([...legacy.keys()].sort(), matrix.map((r) => r.old).sort());
function replacementModule(row) {
    return row.new.startsWith('three/') ? row.new : 'three/addons/' + row.new;
}
const alternatives = new Map();
for (const row of matrix) {
    const spec = replacementModule(row);
    alternatives.set(spec, new Set([...(alternatives.get(spec) || []), row.replacement]));
}
alternatives.get('three/tsl').add('uv');
alternatives.set('three/webgpu', new Set(['PlaneGeometry']));
const newSource = [...alternatives]
    .map(([module, symbols]) => `import { ${[...symbols].join(', ')} } from '${module}';`)
    .concat([
        'declare const colorNode:any, depthNode:any, normalNode:any, velocityNode:any, camera:any;',
        ...matrix.map((row, i) => `const migration${i} = ${row.example};`),
    ])
    .join('\n');
const negativeSource = [
    "import { DefinitelyNotAnExport } from 'three/addons/loaders/GLTFLoader.js';",
    "import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';",
    'void DefinitelyNotAnExport; void new GLTFLoader();',
].join('\n');
const old187 = compile(187, oldSource, 'legacy-imports', [...oldSpec, 'three/addons/loaders/GLTFLoader.js', 'three']);
const old188 = compile(188, oldSource, 'legacy-imports', [...oldSpec, 'three/addons/loaders/GLTFLoader.js', 'three']);
const next = compile(188, newSource, 'replacement-composition', [...alternatives.keys()]);
const controls = [187, 188].map((r) =>
    compile(r, negativeSource, 'named-export-control', ['three/addons/loaders/GLTFLoader.js']),
);
assert.deepEqual(old187.diagnostics, []);
assert(old187.resolved.every((x) => x.found));
assert.deepEqual(
    old188.diagnostics.map((x) => [x.code, x.line]),
    matrix.map((_, i) => [2307, i + 1]),
);
assert(old188.resolved.slice(0, matrix.length).every((x) => !x.found));
assert(old188.resolved.slice(matrix.length).every((x) => x.found));
assert.deepEqual(next.diagnostics, []);
assert(next.resolved.every((x) => x.found));
for (const row of controls)
    assert.deepEqual(
        row.diagnostics.map((x) => [x.code, x.line]),
        [[2305, 1]],
    );
const ast = [187, 188].map((r) => ({ revision: r, rows: inventory(oldSource, 'legacy-imports.mts', r) }));
for (const a of ast)
    assert.deepEqual(
        a.rows.map((r) => r.line),
        matrix.map((_, i) => i + 1),
    );
console.log(
    JSON.stringify(
        {
            compiler: ts.version,
            officialPackagesHaveDeclarations: false,
            scope: 'actual TypeScript module and named-export/JS-inferred call checks, not full declared signature compatibility; no imported code executed',
            matrix,
            legacy: [old187, old188],
            migration: next,
            negativeControls: controls,
            ast,
        },
        null,
        2,
    ),
);
