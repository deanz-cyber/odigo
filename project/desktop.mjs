import { app, BrowserWindow } from 'electron';
import { readFileSync } from 'node:fs';

const config = JSON.parse(readFileSync(new URL('./clients.json', import.meta.url), 'utf8'));
const entry = new URL('/web/', process.env.ODIGO_SERVER_ORIGIN || config.origin);

app.setName('Odigo Desktop');
app.disableHardwareAcceleration();

app.on('ready', () => {
    const window = new BrowserWindow({
        title: app.name,
        show: true,
        width: 1120,
        height: 820,
        minWidth: 360,
        minHeight: 400,
        backgroundColor: '#071929',
        autoHideMenuBar: true,
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: false
        }
    });

    window.loadURL(entry.href).catch(() => {
        window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><title>Odigo Desktop</title><body style="font-family:Segoe UI,sans-serif;background:#071929;color:#fff;display:grid;place-items:center;height:100vh;margin:0"><main><h1>Odigo nije dostupan</h1><p>Server trenutno ne može da se učita.</p><button onclick="location.reload()">Pokušaj ponovo</button></main></body>'));
    });
});

app.on('window-all-closed', () => app.quit());
