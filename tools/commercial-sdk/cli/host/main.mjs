import { app, BrowserWindow, protocol, session } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mountAssets } from './local-resource-contract.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const target = 'airapp://game/index.html';
const csp =
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self'; worker-src 'self' blob:; img-src 'self' data: blob:; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";
protocol.registerSchemesAsPrivileged([
    { scheme: 'airapp', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);
let window;
app.whenReady()
    .then(async () => {
        const mounted = mountAssets(
            path.join(root, 'resources'),
            JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')),
        );
        session.defaultSession.setPermissionRequestHandler((_wc, _permission, cb) => cb(false));
        session.defaultSession.setPermissionCheckHandler(() => false);
        session.defaultSession.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, cb) => {
            const u = new URL(details.url);
            cb({ cancel: !(u.protocol === 'airapp:' && u.hostname === 'game') });
        });
        protocol.handle('airapp', (request) => {
            const u = new URL(request.url);
            const headers = {
                'Content-Security-Policy': csp,
                'X-Content-Type-Options': 'nosniff',
                'Cache-Control': 'no-store',
            };
            if (u.hostname !== 'game' || u.username || u.password || u.port || u.search || u.hash)
                return new Response('', { status: 400, headers });
            if (!['GET', 'HEAD'].includes(request.method)) return new Response('', { status: 405, headers });
            const asset = mounted.get(u.pathname);
            if (!asset) return new Response('', { status: 404, headers });
            return new Response(request.method === 'HEAD' ? null : asset.bytes, {
                headers: { ...headers, 'Content-Type': asset.type },
            });
        });
        window = new BrowserWindow({
            width: 960,
            height: 720,
            webPreferences: {
                sandbox: true,
                contextIsolation: true,
                nodeIntegration: false,
                webSecurity: true,
                devTools: false,
            },
        });
        window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        window.webContents.on('will-navigate', (e, url) => {
            if (url !== target) e.preventDefault();
        });
        await window.loadURL(target);
    })
    .catch((e) => {
        console.error(e);
        app.exit(1);
    });
app.on('window-all-closed', () => app.quit());
