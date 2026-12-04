import { constants, open } from 'node:fs/promises';
import { SPEC_BYTES } from './capabilities.mjs';
import { renderFields, validateAirVfxSpec } from './index.mjs';

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--fields') {
    process.stdout.write(renderFields());
} else {
    let report;
    try {
        if (args.length !== 1 || args[0].startsWith('-'))
            throw Error('Usage: node tools/vfx-spec/cli.mjs <spec.json|--fields>');
        const input = await open(args[0], constants.O_RDONLY | constants.O_NONBLOCK);
        try {
            if (!(await input.stat()).isFile()) throw Error('Expected regular JSON file');
            const data = Buffer.alloc(SPEC_BYTES + 1);
            let length = 0;
            while (length < data.length) {
                const { bytesRead } = await input.read(data, length, data.length - length);
                if (!bytesRead) break;
                length += bytesRead;
            }
            if (length > SPEC_BYTES) throw Error('Spec exceeds 64 KiB');
            report = validateAirVfxSpec(
                JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, length))),
            );
        } finally {
            await input.close();
        }
    } catch (error) {
        report = { ok: false, issues: [{ path: '$', message: error.message }] };
    }
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
}
