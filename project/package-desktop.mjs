import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32') throw new Error('Run the Windows build on Windows.');
const root = dirname(fileURLToPath(import.meta.url));
const electronExe = createRequire(import.meta.url)('electron');
const runtime = dirname(electronExe);
const release = join(root, 'release');
await mkdir(release, { recursive: true });
const folder = await mkdtemp(join(release, 'Odigo-Desktop-'));
try {
    await cp(runtime, folder, { recursive: true });
    await rm(join(folder, 'resources', 'default_app.asar'), { force: true });
    const target = join(folder, 'resources', 'app');
    await mkdir(join(target, 'mobile', 'dist'), { recursive: true });
    for (const file of ['desktop.mjs', 'desktop-preload.cjs', 'mobile/dist/icon-512.png']) {
        await cp(join(root, file), join(target, file));
    }
    const config = JSON.parse(await readFile(join(root, 'clients.json'), 'utf8'));
    const origin = new URL(process.env.ODIGO_SERVER_ORIGIN ?? config.origin);
    if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/') throw new Error('Invalid HTTPS origin.');
    const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
    const manifest = { name: 'odigo-desktop', productName: 'Odigo Desktop', main: 'desktop.mjs', version };
    await writeFile(join(target, 'package.json'), JSON.stringify(manifest));
    await writeFile(join(target, 'clients.json'), JSON.stringify({ origin: origin.origin }));
    const output = join(folder, 'Odigo.exe');
    await rename(join(folder, 'electron.exe'), output);
    console.log('Keep the entire application folder together. Launch', output);
} catch (error) {
    await rm(folder, { recursive: true, force: true });
    throw error;
}
