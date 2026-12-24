import { availableDesktopUpdate } from './desktop-update.mjs';
import { app, BrowserWindow, dialog, ipcMain, session, shell } from 'electron';
import { readFileSync, appendFileSync, mkdirSync, statSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const logDir = join(process.env.LOCALAPPDATA || homedir(), 'Odigo Desktop', 'logs');
const logFile = join(logDir, 'startup.log');
function log(message, error) {
    const detail = error ? ' ' + String(error.stack || error.message || error).replace(/https?:\/\/[^\s]+/g, '[URL]') : '';
    try {
        mkdirSync(logDir, { recursive: true });
        try { if (statSync(logFile).size > 1024 * 1024) renameSync(logFile, logFile + '.old'); } catch {}
        appendFileSync(logFile, new Date().toISOString() + ' ' + message + detail + '\n');
    } catch {}
}
log('Main module entered; Electron ' + process.versions.electron + '; packaged=' + app.isPackaged);
process.on('uncaughtException', error => {
    log('Uncaught exception', error);
    dialog.showErrorBox('Odigo Desktop startup error', 'See startup.log in ' + logDir);
    app.exit(1);
});
process.on('unhandledRejection', error => log('Unhandled rejection', error));
app.on('child-process-gone', (_event, details) => log('Child process gone: ' + details.type + ' ' + details.reason + ' ' + details.exitCode));
app.on('ready', () => log('Electron ready'));
const config = JSON.parse(readFileSync(new URL('./clients.json', import.meta.url), 'utf8'));
const origin = new URL(process.env.ODIGO_SERVER_ORIGIN ?? config.origin);
if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/') {
    throw new Error('Expected an HTTPS origin without credentials, path, query or fragment.');
}
const entry = new URL('/web/?desktop=1', origin);
app.setName('Odigo Desktop');

async function notifyUpdate(window) {
    if (!app.isPackaged || process.platform !== 'win32' || process.arch !== 'x64') return;
    const installed = app.getVersion();
    const latest = await availableDesktopUpdate(origin, installed);
    if (!latest || window.isDestroyed()) return;
    const choice = await dialog.showMessageBox(window, {
        type: 'info', title: 'Odigo Desktop', message: 'Odigo ' + latest + ' is available',
        detail: 'Installed version: ' + installed + '. Open the official download page to update.',
        buttons: ['Open download page', 'Later'], defaultId: 1, cancelId: 1
    });
    if (choice.response === 0) await shell.openExternal(new URL('/download/#windows', origin).href);
}

async function openClient() {
    log('Creating BrowserWindow');
    const window = new BrowserWindow({
        title: app.name, width: 712, height: 548, minWidth: 712, minHeight: 548, useContentSize: true,
        ...(process.platform === 'win32' ? { titleBarStyle: 'hidden',
            titleBarOverlay: { color: '#193459', symbolColor: '#e2f4ff', height: 40 } } : {}),
        backgroundColor: '#071929', autoHideMenuBar: true,
        icon: fileURLToPath(new URL('./mobile/dist/icon-512.png', import.meta.url)),
        webPreferences: {
            preload: fileURLToPath(new URL('./desktop-preload.cjs', import.meta.url)),
            nodeIntegration: false, contextIsolation: true, sandbox: true, webviewTag: false,
        },
    });
    log('BrowserWindow created');
    window.removeMenu();
    const client = window.webContents;
    ipcMain.handle('odigo:installed-version', event => {
        if (event.sender !== client || event.senderFrame !== client.mainFrame || event.senderFrame.url !== entry.href) {
            throw new Error('Rejected installed-version request from an unexpected renderer.');
        }
        return app.getVersion();
    });
    client.on('did-finish-load', () => log('Web client loaded'));
    client.on('did-fail-load', (_event, code, description, _url, mainFrame) => { if (mainFrame) log('Main frame load failed: ' + code + ' ' + description); });
    client.on('render-process-gone', (_event, details) => log('Renderer gone: ' + details.reason + ' ' + details.exitCode));
    window.on('unresponsive', () => log('Window unresponsive'));
    window.on('closed', () => {
        ipcMain.removeHandler('odigo:installed-version');
        log('Window closed');
    });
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
            log('Loading web client');
            await window.loadURL(entry.href);
            log('loadURL completed');
            void notifyUpdate(window).catch(error => log('Update check failed', error));
            return;
        } catch (error) {
            log('loadURL rejected', error);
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
log('Waiting for Electron ready');
// Do not await readiness at ESM module scope: Electron must finish loading the entry module before emitting ready.
app.whenReady().then(async () => {
    log('whenReady resolved');
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    await openClient();
}).catch(error => {
    log('Startup failed', error);
    dialog.showErrorBox('Odigo Desktop startup error', 'See startup.log in ' + logDir);
    app.exit(1);
});
