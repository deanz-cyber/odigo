import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const baseline = process.argv[2] ? resolve(process.argv[2]) : '';
if (!baseline) throw new Error('Pass the extracted original radar-chat baseline as the argument.');
const installer = new URL('install-mobile.mjs', import.meta.url);
const launch = (target, dbPath) => spawnSync(process.execPath, [fileURLToPath(installer), target], {
    encoding: 'utf8', env: { ...process.env, RADAR_DB_PATH: dbPath },
});
async function fixture(run) {
    const temporary = mkdtempSync(join(tmpdir(), 'odigo-install-test-'));
    const target = join(temporary, 'workspace');
    const database = join(temporary, 'live.sqlite');
    cpSync(baseline, target, { recursive: true });
    try { await run(target, database); }
    finally { rmSync(temporary, { recursive: true, force: true }); }
}

test('Installer preserves Classic and snapshots the live database before applying files', () => fixture((target, database) => {
    const db = new DatabaseSync(database);
    try {
        db.exec("PRAGMA journal_mode=WAL; CREATE TABLE payload(name TEXT); INSERT INTO payload VALUES('existing');");
        const classic = readFileSync(join(target, 'app.js'));
        const original = readFileSync(join(target, 'server.mjs'));
        const first = launch(target, database);
        assert.equal(first.status, 0, first.stderr);
        const root = join(target, '.odigo-mobile-backups');
        const saved = join(root, readdirSync(root)[0]);
        assert.deepEqual(readFileSync(join(saved, 'server.mjs')), original);
        assert.deepEqual(readFileSync(join(target, 'app.js')), classic);
        const copied = new DatabaseSync(join(saved, 'radar-chat.sqlite'), { readOnly: true });
        try { assert.equal(copied.prepare('SELECT name FROM payload').get().name, 'existing'); }
        finally { copied.close(); }
        assert.equal(db.prepare('SELECT name FROM payload').get().name, 'existing');
        assert.ok(existsSync(join(target, 'mobile', 'dist', 'app.js')));
        const second = launch(target, database);
        assert.equal(second.status, 0, second.stderr);
        assert.match(second.stdout, /already installed/);
    } finally { db.close(); }
}));

test('Installer merges a non-overlapping local backend edit without a repository', () => fixture((target, database) => {
    const file = join(target, 'server.mjs');
    writeFileSync(file, readFileSync(file, 'utf8') + '\n// local instrumentation marker\n');
    const result = launch(target, database);
    assert.equal(result.status, 0, result.stderr);
    const edited = readFileSync(file, 'utf8');
    assert.match(edited, /local instrumentation marker/);
    assert.match(edited, /\/mobile\//);
}));

test('Installer refuses overlapping edits without replacing local files', () => fixture((target, database) => {
    const file = join(target, 'server.mjs');
    const original = readFileSync(file, 'utf8').replace("const staticFiles = {", "const staticFiles = Object.assign({});\n// local incompatible routing");
    writeFileSync(file, original);
    const result = launch(target, database);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /No project files were overwritten/);
    assert.equal(readFileSync(file, 'utf8'), original);
    assert.equal(existsSync(join(target, 'mobile')), false);
}));

const previousProjects = [process.env.ODIGO_PREVIOUS_PROJECT, process.env.ODIGO_PREVIOUS_PROJECT_2]
    .filter(Boolean).map(directory => resolve(directory));
for (const previous of previousProjects) {
    const version = JSON.parse(readFileSync(join(previous, 'mobile/package.json'), 'utf8')).version;
    test(`v${version} upgrade preserves profiles, messages, contacts and Classic`, () => fixture(async (target, database) => {
        cpSync(previous, target, { recursive: true });
        const { openRadarStore: oldStore } = await import(pathToFileURL(join(previous, 'radar-storage.mjs')));
        const old = oldStore(database);
        const alice = randomUUID();
        const bob = randomUUID();
        try {
            old.register({ id: alice, email: 'alice@test.invalid', name: 'Alice', passwordHash: 'test-record' });
            old.register({ id: bob, email: 'bob@test.invalid', name: 'Bob', passwordHash: 'test-record' });
            old.sendMessage(alice, bob, 'Retained message', randomUUID());
            old.setContact(alice, bob, true);
        } finally { old.close(); }
        const classic = readFileSync(join(target, 'app.js'));
        const priorBundle = readFileSync(join(target, 'mobile/dist/app.js'));
        const first = launch(target, database);
        assert.equal(first.status, 0, first.stderr);
        assert.match(first.stdout, /Updated Odigo Mobile to v0.2.0/);
        assert.deepEqual(readFileSync(join(target, 'app.js')), classic);
        const backupDir = join(target, '.odigo-mobile-backups');
        const saved = join(backupDir, readdirSync(backupDir)[0]);
        assert.deepEqual(readFileSync(join(saved, 'mobile/dist/app.js')), priorBundle);
        const savedDb = new DatabaseSync(join(saved, 'radar-chat.sqlite'), { readOnly: true });
        try { assert.equal(savedDb.prepare('SELECT body FROM messages').get().body, 'Retained message'); }
        finally { savedDb.close(); }
        const { openRadarStore } = await import(pathToFileURL(join(target, 'radar-storage.mjs')));
        const installed = openRadarStore(database);
        try {
            assert.equal(installed.profile(alice).name, 'Alice');
            assert.equal(installed.messages(alice).rows[0].body, 'Retained message');
            assert.deepEqual(installed.contacts(alice).map(row => row.id), [bob]);
            assert.deepEqual(installed.contactGroups(alice), []);
        } finally { installed.close(); }
        assert.notDeepEqual(readFileSync(join(target, 'mobile/dist/app.js')), priorBundle);
        const second = launch(target, database);
        assert.equal(second.status, 0, second.stderr);
        assert.match(second.stdout, /already installed/);
    }));
}
if (previousProjects.length) {
    test('Upgrade detects locally modified mobile files before writing anything', () => fixture((target, database) => {
        cpSync(previousProjects[0], target, { recursive: true });
        const file = join(target, 'mobile/src/main.tsx');
        const edited = readFileSync(file, 'utf8') + '\n// Local customization';
        writeFileSync(file, edited);
        const result = launch(target, database);
        assert.equal(result.status, 1);
        assert.match(result.stderr, /Existing mobile changes overlap/);
        assert.equal(readFileSync(file, 'utf8'), edited);
        assert.doesNotMatch(readFileSync(join(target, 'server.mjs'), 'utf8'), /api\/mobile\/groups/);
    }));
}
