'use strict';

const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { open, writeFile } = require('node:fs/promises');
const path = require('node:path');

async function collectE12Trace(browser, output, measure) {
    const session = await browser.newBrowserCDPSession();
    const { processInfo } = await session.send('SystemInfo.getProcessInfo');
    await writeFile(output + '.processes.json', JSON.stringify(processInfo, null, 2), { flag: 'wx' });
    let sampler;
    let samplerExit;
    if (process.platform === 'win32') {
        const rendererIds = processInfo.filter(({ type }) => type === 'renderer').map(({ id }) => id);
        if (rendererIds.length) {
            sampler = spawn(
                'powershell.exe',
                [
                    '-NoProfile',
                    '-File',
                    path.join(__dirname, 'e12-system-thread-sample.ps1'),
                    rendererIds.join(','),
                    output + '.threads.csv',
                    output + '.stop',
                ],
                { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] },
            );
            const errors = [];
            sampler.stderr.on('data', (bytes) => errors.push(bytes));
            samplerExit = once(sampler, 'close')
                .then(([code, signal]) => ({ code, signal, stderr: Buffer.concat(errors).toString() }))
                .catch((error) => ({ code: null, error: String(error) }))
                .then(async (result) => {
                    await writeFile(output + '.sampler.json', JSON.stringify(result), { flag: 'wx' });
                });
        }
    }
    let started = false;
    try {
        await session.send('Tracing.start', {
            transferMode: 'ReturnAsStream',
            traceConfig: {
                recordMode: 'recordUntilFull',
                includedCategories: [
                    'blink.user_timing',
                    'cc',
                    'viz',
                    'benchmark',
                    'toplevel',
                    'renderer.scheduler',
                    'sequence_manager',
                    'devtools.timeline',
                ],
            },
        });
        started = true;
        return await measure();
    } finally {
        try {
            if (sampler) await writeFile(output + '.stop', '', { flag: 'wx' });
            if (started) {
                const completed = new Promise((resolve) => session.once('Tracing.tracingComplete', resolve));
                await session.send('Tracing.end');
                const { stream, dataLossOccurred } = await completed;
                const file = await open(output + '.chrome.json', 'wx');
                try {
                    let chunk;
                    do {
                        chunk = await session.send('IO.read', { handle: stream });
                        await file.write(Buffer.from(chunk.data, chunk.base64Encoded ? 'base64' : 'utf8'));
                    } while (!chunk.eof);
                } finally {
                    await file.close();
                    await session.send('IO.close', { handle: stream });
                }
                await writeFile(output + '.trace.json', JSON.stringify({ dataLossOccurred }), { flag: 'wx' });
            }
        } finally {
            await session.detach();
            await samplerExit;
        }
    }
}

module.exports = { collectE12Trace };
