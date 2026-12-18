import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
process.env.RADAR_DB_PATH = join(root, 'odigo-mobile-local.sqlite');
const { listen } = await import(pathToFileURL(join(root, 'project', 'server.mjs')));
const address = (await listen()) + '/mobile/';
console.log('Odigo Mobile: ' + address);
if (process.platform === 'win32' && !process.env.ODIGO_NO_BROWSER) {
    const browser = spawn('cmd.exe', ['/d', '/c', 'start', '', address], { stdio: 'ignore', windowsHide: true });
    browser.on('error', () => console.log('Open the address above in your browser.'));
    browser.unref();
}
