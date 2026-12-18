import { app, BrowserWindow, dialog, session, shell } from 'electron';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const config = JSON.parse(readFileSync(new URL('./clients.json', import.meta.url), 'utf8'));
const origin = new URL(process.env.ODIGO_SERVER_ORIGIN ?? config.origin);
if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/') {
    throw new Error('Expected an HTTPS origin without credentials, path, query or fragment.');
}
const entry = new URL('/web/?desktop=1', origin);
app.setName('Odigo Desktop');

async function openClient() {
    const window = new BrowserWindow({
        title: app.name, width: 712, height: 548, minWidth: 712, minHeight: 548, useContentSize: true,
        ...(process.platform === 'win32' ? { titleBarStyle: 'hidden',
            titleBarOverlay: { color: '#193459', symbolColor: '#e2f4ff', height: 40 } } : {}),
        backgroundColor: '#071929', autoHideMenuBar: true,
        icon: fileURLToPath(new URL('./mobile/dist/icon-512.png', import.meta.url)),
        webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webviewTag: false },
    });
    window.removeMenu();
    const client = window.webContents;
    const restrict = (event, destination) => {
        if (destination !== entry.href) event.preventDefault();
    };
    client.on('will-navigate', restrict);
    client.on('will-redirect', restrict);
    client.setWindowOpenHandler(({ url }) => {
        const link = URL.parse(url);
        if (link && ['http:', 'https:'].includes(link.protocol) && !link.username && !link.password) {
            void shell.openExternal(link.href).catch(() => dialog.showErrorBox(app.name, 'Could not open the link.'));
        }
        return { action: 'deny' };
    });
    while (!window.isDestroyed()) {
        try {
            await window.loadURL(entry.href);
            return;
        } catch {
            if (window.isDestroyed()) return;
            const answer = await dialog.showMessageBox(window, {
                type: 'error', message: 'Could not open Odigo.', detail: entry.href,
                buttons: ['Retry', 'Close'], cancelId: 1,
            });
            if (answer.response !== 0) {
                if (!window.isDestroyed()) window.close();
                return;
            }
        }
    }
}

app.on('window-all-closed', () => app.quit());
await app.whenReady();
session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
session.defaultSession.setPermissionCheckHandler(() => false);
await openClient();
