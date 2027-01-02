// Offline, read-only compatibility diagnostics. Never execute or import the inspected source.
const fs = require('node:fs');
const ts = require('typescript');
const legacy = new Map([
    ['postprocessing/SSRPass.js', 'TSL SSRNode; different pipeline, not a WebGLRenderer drop-in'],
    ['postprocessing/GTAOPass.js', 'TSL GTAONode; verify camera depth and the node renderer'],
    ['postprocessing/SSAOPass.js', 'No identical legacy pass; evaluate a camera-scoped AO path'],
    ['postprocessing/SAOPass.js', 'No identical legacy pass; preserve the frozen r187 reference'],
    ['postprocessing/TAARenderPass.js', 'Temporal node passes require history/velocity inputs; not a direct rename'],
    ['objects/Water2.js', 'Water2Mesh with the node renderer; compare flow/refraction separately'],
    ['objects/Refractor.js', 'No equivalent legacy object; requires an explicit refraction design'],
    ['shaders/GammaCorrectionShader.js', 'Check renderer output color management; do not apply gamma twice'],
]);
function inventory(text, filename, revision) {
    if (![187, 188].includes(revision)) throw new Error('Expected reference revision 187 or 188');
    const sf = ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true);
    const out = [];
    function visit(node) {
        let specifier;
        if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) specifier = node.moduleSpecifier;
        else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
            specifier = node.arguments[0];
        if (specifier && ts.isStringLiteralLike(specifier)) {
            const path = specifier.text.replace(/^three\/(?:addons|examples\/jsm)\//, '');
            if (path !== specifier.text && legacy.has(path)) {
                const pos = sf.getLineAndCharacterOfPosition(specifier.getStart(sf));
                out.push({
                    file: filename,
                    line: pos.line + 1,
                    column: pos.character + 1,
                    specifier: specifier.text,
                    status: revision === 188 ? 'REMOVED_IN_R188' : 'AVAILABLE_IN_R187',
                    suggestion: legacy.get(path),
                });
            }
        }
        ts.forEachChild(node, visit);
    }
    visit(sf);
    return out;
}
if (require.main === module) {
    const [rawRevision, ...files] = process.argv.slice(2);
    if (!['187', '188'].includes(rawRevision) || !files.length)
        throw Error('Usage: node migration.cjs 187|188 FILE...');
    const report = files.flatMap((file) => inventory(fs.readFileSync(file, 'utf8'), file, Number(rawRevision)));
    console.log(JSON.stringify(report, null, 2));
    if (report.some((row) => row.status === 'REMOVED_IN_R188')) process.exitCode = 1;
}
module.exports = { inventory, legacy };
