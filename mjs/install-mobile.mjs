import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
    realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { backup, DatabaseSync } from 'node:sqlite';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const source = join(root, 'project');
const input = process.argv[2] ?? (process.platform === 'win32' ? 'D:\\var\\tragac\\radar-chat' : '');
const keyFiles = ['server.mjs', 'radar-storage.mjs'];
const mobilePaths = ['mobile', 'radar-mobile-options.mjs'];
const manifest = JSON.parse(readFileSync(join(here, 'install-baseline.json'), 'utf8'));
const digest = value => createHash('sha256').update(value).digest('hex');
const normalized = file => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

async function snapshotDatabase(target, backupPath) {
    const dataDir = process.env.LOCALAPPDATA
        ? join(process.env.LOCALAPPDATA, 'RadarChat', 'data')
        : join(homedir(), '.radar-chat');
    const database = process.env.RADAR_DB_PATH === ':memory:' ? null :
        resolve(target, process.env.RADAR_DB_PATH || join(dataDir, 'radar-chat.sqlite'));
    if (database && existsSync(database)) {
        const existing = new DatabaseSync(database, { readOnly: true });
        try { await backup(existing, join(backupPath, 'radar-chat.sqlite')); }
        finally { existing.close(); }
    }
}

async function updateInstalled(target, stage) {
    const bundleFile = join(target, 'mobile', 'dist', 'app.js');
    if (!existsSync(bundleFile)) return false;
    const currentBundle = digest(readFileSync(bundleFile));
    if (currentBundle === manifest.bundle) {
        console.log('Odigo Mobile v0.2.0 is already installed.');
        return true;
    }
    const upgrade = manifest.upgrades[currentBundle];
    if (!upgrade) return false;
    for (const [file, expected] of Object.entries(upgrade)) {
        const current = join(target, file);
        const actual = existsSync(current) ? digest(readFileSync(current)) : null;
        if (actual !== expected) {
            throw new Error('Existing mobile changes overlap with this update: ' + file + '. No project files were overwritten.');
        }
        for (let path = current; path !== target; path = dirname(path)) {
            if (existsSync(path) && lstatSync(path).isSymbolicLink()) {
                throw new Error('Expected a regular project path: ' + file);
            }
        }
        const staged = join(stage, file);
        mkdirSync(dirname(staged), { recursive: true });
        cpSync(join(source, file), staged);
    }
    const backupRoot = join(target, '.odigo-mobile-backups');
    mkdirSync(backupRoot, { recursive: true });
    const backupPath = mkdtempSync(join(backupRoot, 'before-v0.2-'));
    await snapshotDatabase(target, backupPath);
    for (const [file, expected] of Object.entries(upgrade)) {
        if (expected === null) continue;
        const backupFile = join(backupPath, file);
        mkdirSync(dirname(backupFile), { recursive: true });
        cpSync(join(target, file), backupFile);
    }
    const changed = [];
    try {
        // Publish the JavaScript entry last, after its companion assets.
        const files = Object.keys(upgrade).sort((a, b) =>
            Number(a === 'mobile/dist/app.js') - Number(b === 'mobile/dist/app.js'));
        for (const file of files) {
            renameSync(join(stage, file), join(target, file));
            changed.push(file);
        }
    } catch (error) {
        for (const file of changed.reverse()) {
            if (upgrade[file] === null) rmSync(join(target, file));
            else cpSync(join(backupPath, file), join(target, file));
        }
        throw error;
    }
    console.log('Updated Odigo Mobile to v0.2.0: ' + target);
    console.log('Backup saved to ' + backupPath);
    console.log('Restart the server, then open http://127.0.0.1:18765/mobile/');
    return true;
}

async function install() {
    if (!input) throw new Error('Supply the path to the existing radar-chat project.');
    const target = realpathSync(resolve(input));
    if (target === realpathSync(source)) throw new Error('The bundled project already contains Odigo Mobile.');
    if (!existsSync(join(target, 'index.html'))) throw new Error('Expected an existing radar-chat project.');
    const lock = join(target, '.odigo-mobile-installing');
    mkdirSync(lock);
    let stage;
    try {
        stage = mkdtempSync(join(target, '.odigo-mobile-stage-'));
        const current = keyFiles.map(file => normalized(join(target, file)));
        if (mobilePaths.some(file => existsSync(join(target, file)))) {
            if (mobilePaths.every(file => existsSync(join(target, file))) && await updateInstalled(target, stage)) return;
            throw new Error('Existing mobile files overlap with this delivery. No project files were overwritten.');
        }

        if (current.every((body, index) => digest(body) === manifest.baseline[keyFiles[index]])) {
            keyFiles.forEach(file => cpSync(join(source, file), join(stage, file)));
        } else {
            keyFiles.forEach((file, index) => writeFileSync(join(stage, file), current[index]));
            const merge = spawnSync('git', ['apply', '--whitespace=nowarn', join(root, 'patch', 'backend.patch')], {
                cwd: stage, encoding: 'utf8',
            });
            if (merge.error || merge.status !== 0) {
                throw new Error('Existing server or storage differs at a required patch location. No project files were overwritten.');
            }
        }

        for (const file of ['app.js', 'index.html', 'odigo-classic.css', 'radar-avatars.mjs',
            'radar-filters.mjs', 'radar-realtime.mjs']) {
            statSync(join(target, file));
        }
        for (const file of [...keyFiles, ...mobilePaths]) {
            if (existsSync(join(target, file)) && lstatSync(join(target, file)).isSymbolicLink()) {
                throw new Error('Expected a regular project path: ' + file);
            }
        }
        mobilePaths.forEach(file => cpSync(join(source, file), join(stage, file), { recursive: true }));

        const backupRoot = join(target, '.odigo-mobile-backups');
        mkdirSync(backupRoot, { recursive: true });
        const backupPath = mkdtempSync(join(backupRoot, new Date().toISOString().slice(0, 10) + '-'));
        keyFiles.forEach(file => cpSync(join(target, file), join(backupPath, file)));
        await snapshotDatabase(target, backupPath);

        const written = [];
        try {
            for (const file of [...mobilePaths, ...keyFiles]) {
                renameSync(join(stage, file), join(target, file));
                written.push(file);
            }
        } catch (error) {
            for (const file of written.reverse()) {
                if (keyFiles.includes(file)) cpSync(join(backupPath, file), join(target, file));
                else rmSync(join(target, file), { recursive: true });
            }
            throw error;
        }
        console.log('Installed to ' + target);
        console.log('Backup: ' + backupPath);
        console.log('Start or restart node server.mjs from that folder, then open http://127.0.0.1:18765/mobile/.');
    } finally {
        if (stage) rmSync(stage, { recursive: true, force: true });
        rmSync(lock, { recursive: true, force: true });
    }
}

try { await install(); }
catch (error) { console.error('Installation stopped: ' + error.message); process.exitCode = 1; }
