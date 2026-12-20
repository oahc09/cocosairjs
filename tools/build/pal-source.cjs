/* Reproduce Web PAL from the frozen public MIT source, never from engine-pal dist. */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const ts = require('typescript');
const { replaceExactly, patchStartupBinding } = require('./startup-binding-patch.cjs');
const ROOT = path.resolve(__dirname, '../..');
const SOURCE = path.join(ROOT, 'vendor/pal-source');
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

function generate() {
    const manifest = JSON.parse(fs.readFileSync(path.join(SOURCE, 'manifest.json')));
    const license = fs.readFileSync(path.join(SOURCE, 'LICENSE'));
    if (hash(license) !== manifest.licenseSha256 || !license.toString().startsWith('MIT License'))
        throw Error('PAL source license drift');
    if (manifest.typescriptVersion !== ts.version) throw Error('PAL compiler version differs from the frozen manifest');
    const outputs = new Map();
    const notices = [];
    for (const row of manifest.inputs) {
        const bytes = fs.readFileSync(path.join(SOURCE, row.source));
        const blob = crypto
            .createHash('sha1')
            .update(Buffer.concat([Buffer.from('blob ' + bytes.length + '\0'), bytes]))
            .digest('hex');
        if (hash(bytes) !== row.sha256 || blob !== row.gitBlob) throw Error('PAL public source drift: ' + row.source);
        const original = bytes.toString('utf8');
        const header = original.match(/^\/\*[\s\S]*?\*\//);
        if (header && /Copyright/.test(header[0])) notices.push(row.source + '\n' + header[0]);
        let source = original;
        const replace = (before, after) => {
            source = replaceExactly(source, before, after, row.source);
        };
        if (
            /^pal\/input\/web\/(keyboard|mouse|touch)-input\.ts$/.test(row.source) ||
            row.source === 'pal/screen-adapter/web/screen-adapter.ts' ||
            /^pal\/audio\/web\/player-(dom|web)\.ts$/.test(row.source)
        ) {
            replace(
                "document.getElementById('GameCanvas')",
                "((globalThis as any).__CC_CANVAS__ || document.getElementById('GameCanvas'))",
            );
        }
        if (row.source === 'pal/env/web/env.ts') {
            replace(
                "document.querySelector('#GameCanvas')",
                "((globalThis as any).__CC_CANVAS__ || document.querySelector('#GameCanvas'))",
            );
        }
        if (row.source === 'pal/pacer/pacer-web.ts') {
            replace(
                'const FRAME_RESET_TIME = 2000;',
                '// Browser rAF timestamps may be quantized at a slot boundary.\nconst RAF_TIMESTAMP_TOLERANCE_MS = 0.125;',
            );
            replace(
                `        const currTime = performance.now();
        const elapseTime = currTime - this._startTime;
        const elapseFrame = Math.floor(elapseTime / this._frameTime);
        if (elapseFrame < 0) {
            this._startTime = currTime;
            this._frameCount = 0;
        }`,
                `        // Use the browser frame time rather than the time when this callback was dispatched.
        const currTime = Number.isFinite(stamp) ? stamp : performance.now();
        if (this._frameCount === 0 || currTime < this._startTime) {
            this._startTime = currTime;
            this._frameCount = 0;
        }
        const elapseTime = currTime - this._startTime;
        const tolerance = Math.min(RAF_TIMESTAMP_TOLERANCE_MS, this._frameTime * 0.01);
        const elapseFrame = Math.floor((elapseTime + tolerance) / this._frameTime);`,
            );
        }
        if (row.source === 'pal/screen-adapter/web/screen-adapter.ts') {
            source = require('./screen-layout-patch.cjs').patchScreenLayout(source);
            replace(
                'return Math.min(window.devicePixelRatio ?? 1, 2);',
                'const airCap = Number((window as any).__CCDPR_CAP__); const cap = Number.isFinite(airCap) && airCap > 0 ? airCap : (this._maxDevicePixelRatio ?? 2); return Math.min(window.devicePixelRatio ?? 1, cap);',
            );
            replace(
                '    public get devicePixelRatio',
                `    private _maxDevicePixelRatio: number | null = null;
    public get maxDevicePixelRatio (): number | null { return this._maxDevicePixelRatio; }
    public get devicePixelRatio`,
            );
            replace(
                '    public init (options: IScreenOptions, cbToRebuildFrameBuffer: () => void): void {',
                `    public init (options: IScreenOptions, cbToRebuildFrameBuffer: () => void): void {
        const maximum = options.maxDevicePixelRatio;
        if (maximum != null && (typeof maximum !== 'number' || !Number.isFinite(maximum) || maximum < 1)) {
            throw new RangeError('screen.maxDevicePixelRatio must be a finite number >= 1.');
        }
        this._maxDevicePixelRatio = maximum ?? null;`,
            );
            replace('result.width *= dpr;', 'result.width = Math.round(result.width * dpr);');
            replace('result.height *= dpr;', 'result.height = Math.round(result.height * dpr);');
        }
        if (row.source === 'pal/input/web/gamepad-input.ts') {
            // Unmapped Web Gamepads can omit controls in the standard layout.
            for (const control of [
                'SOUTH', 'EAST', 'WEST', 'NORTH', 'L1', 'L2', 'L3', 'R1', 'R2', 'R3',
                'SHARE', 'OPTIONS', 'DPAD_UP', 'DPAD_DOWN', 'DPAD_LEFT', 'DPAD_RIGHT',
            ]) {
                replace(
                    `return webGamepad.buttons[BUTTON_${control}].value;`,
                    `return webGamepad.buttons[BUTTON_${control}]?.value ?? 0;`,
                );
            }
            replace(
                '        const cachedButtons = cachedGamepad.buttons;',
                `        // A different XR input source can reuse a hand between frames.
        if (currGamepad.buttons.length !== cachedGamepad.buttons.length
            || currGamepad.axes.length !== cachedGamepad.axes.length) {
            return true;
        }
        const cachedButtons = cachedGamepad.buttons;`,
            );
        }
        if (row.source === 'pal/input/web/touch-input.ts') {
            // Native touchcancel/scroll events can be non-cancelable. Preserve
            // touch retirement and dispatch without attempting an invalid cancel.
            replace('if (event.target === this._canvas) {', 'if (event.target === this._canvas && event.cancelable) {');
            // AIR: scale CSS offsets by canvas buffer/CSS ratio, not bare DPR.
            // When the host CSS-sizes the canvas away from buffer/DPR (embedded
            // chat windows, max-width shrink, fixed-size back screens), DPR-only
            // scaling shifts every hit test away from the visible pixels. In the
            // standard full-window layout buffer/CSS == DPR, so this is a no-op.
            replace(
                `        const dpr = screenAdapter.devicePixelRatio;
        x *= dpr;
        y *= dpr;`,
                `        const dpr = screenAdapter.devicePixelRatio;
        // The rotation above restores local axes; only the CSS extents swap.
        const cssWidth = screenAdapter.isFrameRotated ? canvasRect.height : canvasRect.width;
        const cssHeight = screenAdapter.isFrameRotated ? canvasRect.width : canvasRect.height;
        const scaleX = cssWidth > 0 && this._canvas ? this._canvas.width / cssWidth : dpr;
        const scaleY = cssHeight > 0 && this._canvas ? this._canvas.height / cssHeight : dpr;
        x *= scaleX;
        y *= scaleY;`,
            );
        }
        if (row.source === 'pal/input/web/mouse-input.ts') {
            // AIR: scale CSS offsets by canvas buffer/CSS ratio, not bare DPR
            // (see touch-input patch). Standard full-window layout is unchanged
            // because buffer/CSS == DPR there; CSS-shrunk/embedded canvases get
            // hit tests aligned with the visible pixels again.
            replace(
                `        const dpr = screenAdapter.devicePixelRatio;
        let x = this._pointLocked ? (this._preMousePos.x / dpr + mouseEvent.movementX) : (mouseEvent.clientX - canvasRect.x);
        let y = this._pointLocked ? (this._preMousePos.y / dpr - mouseEvent.movementY) : (canvasRect.y + canvasRect.height - mouseEvent.clientY);
        x *= dpr;
        y *= dpr;`,
                `        const dpr = screenAdapter.devicePixelRatio;
        const scaleX = canvasRect.width > 0 && this._canvas ? this._canvas.width / canvasRect.width : dpr;
        const scaleY = canvasRect.height > 0 && this._canvas ? this._canvas.height / canvasRect.height : dpr;
        let x = this._pointLocked ? (this._preMousePos.x / scaleX + mouseEvent.movementX) : (mouseEvent.clientX - canvasRect.x);
        let y = this._pointLocked ? (this._preMousePos.y / scaleY - mouseEvent.movementY) : (canvasRect.y + canvasRect.height - mouseEvent.clientY);
        x *= scaleX;
        y *= scaleY;`,
            );
            // Mouseup now bubbles to the existing window listener; dispatch it only once.
            replace("        this._canvas?.addEventListener('mouseup', this._handleMouseUp);\n", '');
            // Let host DOM listeners observe mouse input; cancel only canvas defaults.
            source = replaceExactly(
                source,
                '            mouseEvent.stopPropagation();\n',
                '',
                row.source + ': mouse propagation',
            );
            source = replaceExactly(
                source,
                '        mouseEvent.stopPropagation();\n',
                '',
                row.source + ': wheel propagation',
            );
            source = replaceExactly(
                source,
                'if (mouseEvent.target === this._canvas) {',
                'if (mouseEvent.target === this._canvas && mouseEvent.cancelable) {',
                row.source + ': cancellation',
                2,
            );
        }
        source = patchStartupBinding(source, row.source);
        source = require('./touch-transition-patch.cjs').patchTouchContinuity(source, row.source);
        source = require('./audio-cancellation-patch.cjs').patchAudioCancellation(source, row.source);
        source = require('./audio-readiness-patch.cjs').patchAudioReadiness(source, row.source);
        source = require('./audio-playback-patch.cjs').patchAudioPlayback(source, row.source);
        const result = ts.transpileModule(source, {
            compilerOptions: {
                target: ts.ScriptTarget.ES2020,
                module: ts.ModuleKind.ES2020,
                newLine: ts.NewLineKind.LineFeed,
                removeComments: false,
                useDefineForClassFields: false,
            },
            fileName: row.source,
        });
        // ESM top-level this is undefined: the emitted decorator helper always
        // selects its local function. Preserve that behavior without the dead read.
        const esm = result.outputText.replace(
            'var __decorate = (this && this.__decorate) || function',
            'var __decorate = function',
        );
        outputs.set(
            row.output,
            original.includes('Permission is hereby granted') ? esm : '/*\n' + license.toString() + '\n*/\n' + esm,
        );
    }
    // Emit declarations from the frozen sources, including input value types.
    const tempBase = path.resolve(os.tmpdir());
    const temp = fs.mkdtempSync(path.join(tempBase, 'cocosair-pal-dts-'));
    try {
        for (const rel of ['pal/audio/type', 'pal/input/input-source']) {
            const file = path.join(temp, path.basename(rel) + '.ts');
            const declarationSource = fs.readFileSync(path.join(SOURCE, rel + '.ts'), 'utf8');
            fs.writeFileSync(
                file,
                require('./audio-readiness-patch.cjs').patchAudioReadiness(declarationSource, rel + '.ts'),
            );
            ts.createProgram([file, path.join(ROOT, 'src/@types/globals.d.ts')], {
                declaration: true,
                emitDeclarationOnly: true,
                noEmitOnError: false,
                types: [],
                skipLibCheck: true,
                newLine: ts.NewLineKind.LineFeed,
                target: ts.ScriptTarget.ES2020,
            }).emit(undefined, (name, text) => {
                if (name.endsWith(path.basename(rel) + '.d.ts')) {
                    const header = fs
                        .readFileSync(path.join(SOURCE, rel + '.ts'), 'utf8')
                        .match(/^\/\*[\s\S]*?\*\//)[0];
                    outputs.set('src/' + rel + '.d.ts', header + '\n' + text);
                }
            });
        }
    } finally {
        if (!path.resolve(temp).startsWith(tempBase + path.sep)) throw Error('Invalid PAL temp cleanup path');
        fs.rmSync(temp, { recursive: true, force: true });
    }
    if (!outputs.has('src/pal/audio/type.d.ts') || !outputs.has('src/pal/input/input-source.d.ts'))
        throw Error('PAL declaration emission failed');
    outputs.set('licenses/LICENSE_pal.txt', license);
    outputs.set(
        'licenses/NOTICE_pal.txt',
        'Cocos PAL public source notices\nCommit: ' + manifest.revision + '\n\n' + notices.join('\n\n') + '\n',
    );
    return { manifest, outputs };
}

function check() {
    const failures = [];
    try {
        const { outputs } = generate();
        for (const [file, bytes] of outputs) {
            const target = path.join(ROOT, file);
            if (!fs.existsSync(target) || !fs.readFileSync(target).equals(Buffer.from(bytes)))
                failures.push('PAL generated bytes/notice drift: ' + file);
        }
        const walk = (dir) => {
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                const file = path.join(dir, entry.name);
                if (entry.isDirectory()) walk(file);
                else if (!outputs.has(path.relative(ROOT, file).replace(/\\/g, '/')))
                    failures.push('Unregistered PAL output: ' + file);
            }
        };
        walk(path.join(ROOT, 'src/pal'));
    } catch (error) {
        failures.push(error.message);
    }
    return failures;
}

if (require.main === module) {
    if (process.argv.includes('--write')) {
        const { outputs } = generate();
        for (const [file, bytes] of outputs) {
            const target = path.join(ROOT, file);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, bytes);
        }
    }
    const failures = check();
    console.log(JSON.stringify({ ok: failures.length === 0, failures }));
    process.exitCode = failures.length ? 1 : 0;
}
module.exports = { generate, check };
