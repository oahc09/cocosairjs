/**
 * Phase 6 — Cocos AIR 构建脚本。
 *
 * 用法: node tools/build/build.cjs [--min] [--format esm|system]
 *
 * 产出（ESM, three.js 风格）:
 *   build/cocosair.module.js       (dev, --format esm)
 *   build/cocosair.module.min.js   (--min)
 *   build/cc.js                    (systemjs 格式，用于 baseline 对比)
 *
 * 引擎根目录为 src/（与上游相对布局一致）；feature 集见 docs/reference/web-features.md。
 */
const { join, dirname, resolve, relative, isAbsolute } = require('path');
const fs = require('fs');
const { ensureDir, moveSync, existsSync } = require('fs-extra');
const { buildEngine } = require('@cocos/ccbuild');
const { withIncrementalCache, acquireBuildLock } = require('./incremental.cjs');
const { withESMHelpers } = require('./esm-helpers.cjs');
const { lineEndingsPlugin } = require('./line-endings.cjs');
const { externalizeSources } = require('./source-map-publication.cjs');
const { stageBox3DAssets, box3DAssetsPlugin } = require('./box3d-assets.cjs');
const { resolveBuildDate, readBuildNumber, commitBuildNumber, buildMetadataPlugin } = require('./build-metadata.cjs');

const ROOT = join(__dirname, '..', '..');
const ENGINE = join(ROOT, 'src');

const AIR_FEATURES = require('./default-features.cjs').DEFAULT_FEATURES.slice();

// 常量组合构建验证（计划书 GG/GE 口径）：AIR_FEATURES=air,base,... 覆盖默认集合，
// 与 tools/analyze/dep-graph.cjs 的同名环境变量语义一致。
const FEATURES = (process.env.AIR_FEATURES || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
const spark = process.argv.includes('--spark');
if (spark && (FEATURES.length || process.argv.includes('--min') || process.argv.includes('system'))) {
    throw new Error(
        '--spark builds a standalone unminified ESM module; AIR_FEATURES/system/min overrides are not supported.',
    );
}
// 变体构建（feature 集被覆盖，或产物被 AIR_OUT_DIR 重定向到仓库外）既不共享默认集合的
// 增量缓存，也不写 build/ 的发布附属产物，避免污染共用工作树里的默认 bundle。
const OUT = process.env.AIR_OUT_DIR ? resolve(process.env.AIR_OUT_DIR) : join(ROOT, 'build');
const VARIANT = spark || FEATURES.length > 0 || OUT !== join(ROOT, 'build');

// r43 实测：ccbuild 对**未在引擎 cc.config.json 里声明**的 feature 名是静默忽略的——
// 变体构建 EXIT=0、产物与默认逐字节相同，等于什么都没开（变体取证会整批失效）。
// 故在构建前先按声明面校验，未声明即失败退出，逼使用者先登记 feature unit。
const viewer = process.argv.includes('--startup-viewer');
const { FEATURES: VIEWER_FEATURES, assertSeparateOutput } = require('./startup-viewer.cjs');
const EFFECTIVE = viewer ? VIEWER_FEATURES : FEATURES.length ? FEATURES : AIR_FEATURES;
const DECLARED = new Set(Object.keys(require(join(ENGINE, 'cc.config.json')).features || {}));
const UNDECLARED = EFFECTIVE.filter((f) => !DECLARED.has(f));
if (UNDECLARED.length) {
    console.error(
        `[build] FAILED: feature 未在 ${relative(ROOT, join(ENGINE, 'cc.config.json'))} 声明（ccbuild 会静默忽略，产物与默认逐字节相同）: ${UNDECLARED.join(', ')}`,
    );
    console.error(`[build] 当前已声明 ${DECLARED.size} 个 feature unit；请先按官方原文登记，再构建该变体。`);
    process.exit(1);
}

const args = process.argv.slice(2);
const min = args.includes('--min');
const formatIdx = args.indexOf('--format');
const moduleFormat = formatIdx >= 0 ? args[formatIdx + 1] : 'esm';
const deferGltf = args.includes('--defer-gltf-effect');
if (viewer || deferGltf) {
    assertSeparateOutput({
        standard: join(ROOT, 'build'),
        destination: OUT,
        explicit: !!process.env.AIR_OUT_DIR,
        incompatible: spark || FEATURES.length > 0 || moduleFormat !== 'esm' || (viewer && deferGltf),
        flag: viewer ? '--startup-viewer' : '--defer-gltf-effect',
    });
}
if (!viewer && FEATURES.includes('air-viewer')) {
    throw Error('Use --startup-viewer, not AIR_FEATURES=air-viewer.');
}

(async function exec() {
    if (spark) {
        await require('./spark-module.cjs').buildSparkModule(OUT);
        return;
    }
    const release = await acquireBuildLock(ROOT);
    try {
        // 唯一临时目录：避免 emptyDir 对上一次产物做批量删除（本机 safe-delete shim 会拦截）。
        // 旧 tmp 目录清理失败时静默忽略（build/ 已 gitignore），不阻塞构建。
        const tmpOut = join(OUT, `.tmp-${min ? 'min' : 'dev'}-${Date.now()}`);
        await ensureDir(tmpOut);

        console.log(`[build] cocosair moduleFormat=${moduleFormat} min=${min}`);
        const buildDate = resolveBuildDate(process.env.SOURCE_DATE_EPOCH);
        const buildNumber = readBuildNumber(ROOT) + 1;
        console.log(`[build] AIR_BUILD_DATE=${buildDate} AIR_BUILD_NUMBER=${buildNumber}`);
        require('./builtin-assets.cjs').verify();
        if (!viewer) {
            require('./webgpu-assets.cjs').copy(ROOT, OUT);
            require('./box2d3.cjs').copy(OUT);
        }
        const box3dAssets = await stageBox3DAssets({
            features: EFFECTIVE,
            outputDirectory: OUT,
            buildDirectory: process.env.AIR_BOX3D_ST_BUILD_DIR,
        });
        const gltf = deferGltf ? require('./deferred-gltf-effect.cjs').deferredGltfEffect(ROOT) : null;
        const started = Date.now();
        const build = () =>
            withESMHelpers(
                ROOT,
                () =>
                    buildEngine({
                        engine: ENGINE,
                        moduleFormat,
                        mode: 'BUILD',
                        platform: 'HTML5',
                        out: tmpOut,
                        compress: min,
                        // Web consumers commonly deploy with CSP script-src without unsafe-eval.
                        // The upstream SUPPORT_JIT path constructs Function(...) during module
                        // evaluation; select its existing non-JIT scheduler for the Web bundle.
                        flags: { SUPPORT_JIT: false },
                        // V0.2 Task 10（L11）：dev 构建必须附带 source map，浏览器异常可定位 src/**/*.ts。
                        sourceMap: true,
                        features: EFFECTIVE,
                        // Air 面向现代浏览器（ESM 产物）。不设 targets 时 ccbuild 的降级变换
                        // 会把 `for (let ...)` 闭包转换为 _loop 函数，与 rollup scope 提升组合
                        // 会产生 `_i is not defined` 的上游变换 bug（program-lib 布局合并路径）。
                        targets: { chrome: '66' },
                    }),
                [
                    ...(gltf ? [gltf.plugin] : []),
                    lineEndingsPlugin(),
                    require('./webgpu-assets.cjs').webgpuAssetsPlugin(ROOT),
                    require('./box2d3.cjs').box2dAssetsPlugin(),
                    ...(box3dAssets ? [box3DAssetsPlugin(box3dAssets)] : []),
                    buildMetadataPlugin(ROOT, buildDate, buildNumber),
                ],
            );
        // Single-shot qualification builds need no reusable module graph or JSON cache.
        if (!min && moduleFormat === 'esm' && !VARIANT && process.env.AIR_BUILD_INCREMENTAL !== '0')
            await withIncrementalCache(ROOT, build);
        else await build();
        console.log(`[build] ccbuild done in ${((Date.now() - started) / 1000).toFixed(1)}s`);

        gltf?.publish(OUT);

        // 归一化产物名并移动到 build/ 根目录：
        //   ESM  dev: build/cocosair.module.js      min: build/cocosair.module.min.js
        //   SYS  dev: build/cc.js
        const bundleName = viewer
            ? min ? 'cocosair.viewer.min.mjs' : 'cocosair.viewer.mjs'
            : min ? 'cocosair.module.min.js' : moduleFormat === 'esm' ? 'cocosair.module.js' : 'cc.js';
        const candidates = moduleFormat === 'esm' ? ['cc.mjs', 'cc.js'] : ['cc.js'];
        let moved = false;
        for (const c of candidates) {
            const p = join(tmpOut, c);
            if (existsSync(p)) {
                moveSync(p, join(OUT, bundleName), { overwrite: true });
                moved = true;
                break;
            }
        }
        if (!moved) {
            console.error('[build] FAILED: bundle output not found:', candidates.join(', '));
            process.exit(1);
        }
        // V0.2 Task 10（L11）：source map 与 bundle 同名搬运（cc.js.map → cocosair.module.js.map）
        const mapCandidates = candidates.map((c) => c + '.map');
        for (const m of mapCandidates) {
            const p = join(tmpOut, m);
            if (existsSync(p)) {
                const map = JSON.parse(fs.readFileSync(p, 'utf8'));
                map.file = bundleName;
                map.sources = map.sources.map((source) => {
                    if (isAbsolute(source) || /^[a-z]+:/i.test(source)) return source;
                    return relative(OUT, resolve(dirname(p), source)).replace(/\\/g, '/');
                });
                // Keep mappings intact; repository deployments resolve ../src/.
                // npm already strips sourceMappingURL and does not ship maps.
                fs.writeFileSync(join(OUT, bundleName + '.map'), JSON.stringify(externalizeSources(map)));
                // bundle 内 sourceMappingURL 指向 cc.js.map，需改写为最终产物名
                const bundlePath = join(OUT, bundleName);
                const code = fs.readFileSync(bundlePath, 'utf8');
                const patched = code.replace(
                    /\/\/# sourceMappingURL=.*?(\s*)$/,
                    `//# sourceMappingURL=${bundleName}.map$1`,
                );
                if (patched !== code) {
                    fs.writeFileSync(bundlePath, patched);
                }
                const binding = require('./source-binding.cjs').createSourceBinding(ROOT, bundlePath, map);
                fs.writeFileSync(bundlePath + '.sources.json', JSON.stringify(binding, null, 2) + '\n');
                console.log('[build] output: ' + relative(ROOT, join(OUT, bundleName + '.map')) + ' (source map)');
                break;
            }
        }
        console.log('[build] output: ' + relative(ROOT, join(OUT, bundleName)) + (VARIANT ? '  [variant]' : ''));
        if (!VARIANT) {
            require('./runtime-layout.cjs').removeRetiredEntries(OUT);
            // R1（v051 review）：根 package.json 是 type:commonjs（构建工具链需要），
            // 而 build/ 产物是 ESM。随包在 build/ 内发出 {"type":"module"}，
            // Node 按最近 package.json 解析模块格式，tarball 才能真实 import。
            fs.writeFileSync(join(OUT, 'package.json'), JSON.stringify({ type: 'module' }, null, 2) + '\n');
            console.log('[build] output: ' + relative(ROOT, join(OUT, 'package.json')) + ' (type: module)');
            // gltf-decoders 内是 CommonJS .js（draco3d 等）：最近 package.json 必须翻回 commonjs
            fs.mkdirSync(join(OUT, 'gltf-decoders'), { recursive: true });
            fs.writeFileSync(
                join(OUT, 'gltf-decoders', 'package.json'),
                JSON.stringify({ type: 'commonjs' }, null, 2) + '\n',
            );
            console.log('[build] output: ' + relative(ROOT, OUT) + '/gltf-decoders/package.json (type: commonjs)');
        }
        // F-83: 成功路径末尾回收中间目录（每次构建泄漏 9-11 MB 孤儿 map）；
        // 失败路径（上方 exit(1)）故意保留 tmpOut 以便诊断，且 build/.tmp-rollup-cache 是另一套持久缓存，不在此域内。
        try {
            fs.rmSync(tmpOut, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
            console.log('[build] cleaned: ' + relative(ROOT, tmpOut));
        } catch (e) {
            console.warn('[build] WARNING tmp dir left behind: ' + relative(ROOT, tmpOut) + ' (' + e.message + ')');
        }
        commitBuildNumber(ROOT, buildNumber);
    } finally {
        release();
    }
})().catch((e) => {
    console.error('[build] FAILED:', e && e.message ? e.message : e);
    process.exit(1);
});
