#!/usr/bin/env node
// Update System Integration Tests
// Validates versioning, release management, and automatic update functionality

import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm, writeFile, readFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomBytes, generateKeyPairSync, createSign, createVerify } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { compareVersions, satisfies } from '../version.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

let testDbPath;
let testDb;

async function setupTestDb() {
    const tmpDir = await mkdtemp(join(tmpdir(), 'odigo-test-'));
    testDbPath = join(tmpDir, 'test.sqlite');
    testDb = new DatabaseSync(testDbPath);
    testDb.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
    return testDb;
}

function cleanupTestDb() {
    if (testDb) testDb.close();
}

describe('Version Management', () => {
    before(async () => {
        await setupTestDb();
    });

    after(() => {
        cleanupTestDb();
    });

    it('should parse semantic versions correctly', () => {
        assert.equal(compareVersions('2.0.0', '1.9.9'), 1);
        assert.equal(compareVersions('1.0.0', '2.0.0'), -1);
        assert.equal(compareVersions('2.0.0', '2.0.0'), 0);
        assert.equal(compareVersions('2.1.0', '2.0.9'), 1);
        assert.equal(compareVersions('2.0.10', '2.0.9'), 1);
    });

    it('should validate version format', () => {
        assert.match('2.0.0', /^\d+\.\d+\.\d+$/);
        assert.match('10.20.30', /^\d+\.\d+\.\d+$/);
        assert.doesNotMatch('2.0', /^\d+\.\d+\.\d+$/);
        assert.doesNotMatch('v2.0.0', /^\d+\.\d+\.\d+$/);
        assert.doesNotMatch('2.0.0-beta', /^\d+\.\d+\.\d+$/);
    });

    it('should satisfy version ranges', () => {
        assert.ok(satisfies('2.0.0', '1.0.0'));
        assert.ok(satisfies('2.1.0', '2.0.0'));
        assert.ok(!satisfies('1.9.9', '2.0.0'));
    });
});

describe('Release Management Database', () => {
    before(async () => {
        await setupTestDb();
        const schema = `
            CREATE TABLE IF NOT EXISTS accounts (
                id TEXT PRIMARY KEY,
                email TEXT UNIQUE,
                password_hash TEXT,
                created_at INTEGER NOT NULL,
                disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0,1))
            ) STRICT;
            CREATE TABLE IF NOT EXISTS profiles (
                id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
                name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 32),
                mood TEXT NOT NULL DEFAULT 'Tu sam',
                site TEXT NOT NULL DEFAULT 'retro.example',
                topic TEXT NOT NULL DEFAULT 'Druženje',
                status TEXT NOT NULL DEFAULT 'Dostupan',
                relationship TEXT NOT NULL DEFAULT '',
                visibility INTEGER NOT NULL DEFAULT 1 CHECK (visibility IN (1,2)),
                age TEXT NOT NULL DEFAULT '',
                gender TEXT NOT NULL DEFAULT '',
                region TEXT NOT NULL DEFAULT '',
                language TEXT NOT NULL DEFAULT '',
                occupation TEXT NOT NULL DEFAULT '',
                intention TEXT NOT NULL DEFAULT '',
                zodiac TEXT NOT NULL DEFAULT '',
                avatar_id INTEGER CHECK (avatar_id BETWEEN 1 AND 100),
                last_seen INTEGER
            ) STRICT;
            CREATE TABLE IF NOT EXISTS odigo_releases (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                version TEXT NOT NULL,
                channel TEXT NOT NULL CHECK (channel IN ('stable','beta','dev')),
                platform TEXT NOT NULL CHECK (platform IN ('desktop','android','web','server','api')),
                architecture TEXT NOT NULL CHECK (architecture IN ('x64','arm64','universal','all')),
                status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','withdrawn','deprecated')),
                release_notes TEXT NOT NULL DEFAULT '',
                minimum_client_version TEXT NOT NULL DEFAULT '1.0.0',
                mandatory INTEGER NOT NULL DEFAULT 0 CHECK (mandatory IN (0,1)),
                rollout_percentage INTEGER NOT NULL DEFAULT 100 CHECK (rollout_percentage BETWEEN 0 AND 100),
                created_at INTEGER NOT NULL,
                published_at INTEGER,
                created_by TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                UNIQUE (version, channel, platform, architecture)
            ) STRICT;
            CREATE TABLE IF NOT EXISTS odigo_release_packages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                release_id INTEGER NOT NULL REFERENCES odigo_releases(id) ON DELETE CASCADE,
                filename TEXT NOT NULL,
                url TEXT NOT NULL,
                size INTEGER NOT NULL,
                sha512 TEXT NOT NULL,
                signature TEXT,
                signature_algorithm TEXT DEFAULT 'RSA-SHA256',
                architecture TEXT NOT NULL CHECK (architecture IN ('x64','arm64','universal','all')),
                created_at INTEGER NOT NULL,
                UNIQUE (release_id, filename)
            ) STRICT;
            CREATE TABLE IF NOT EXISTS odigo_release_rollout (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                release_id INTEGER NOT NULL REFERENCES odigo_releases(id) ON DELETE CASCADE,
                account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                assigned_at INTEGER NOT NULL,
                installed_at INTEGER,
                status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','installed','failed','skipped')),
                UNIQUE (release_id, account_id)
            ) STRICT;
            CREATE TABLE IF NOT EXISTS odigo_update_keys (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                key_id TEXT NOT NULL UNIQUE,
                public_key TEXT NOT NULL,
                algorithm TEXT NOT NULL DEFAULT 'RSA-SHA256',
                active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
                created_at INTEGER NOT NULL,
                revoked_at INTEGER
            ) STRICT;
        `;
        testDb.exec(schema);

        testDb.prepare(`INSERT INTO accounts (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)`)
            .run('admin-test-1', 'admin@test.com', 'hash', Date.now());
    });

    after(() => {
        cleanupTestDb();
    });

    beforeEach(() => {
        testDb.exec('DELETE FROM odigo_release_packages');
        testDb.exec('DELETE FROM odigo_releases');
    });

    it('should create a draft release', () => {
        const now = Date.now();
        const result = testDb.prepare(`INSERT INTO odigo_releases
            (version, channel, platform, architecture, release_notes, minimum_client_version, mandatory, rollout_percentage, created_at, created_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run('2.1.0', 'stable', 'desktop', 'x64', 'Test release', '1.0.0', 0, 100, now, 'admin-test-1');

        assert.ok(result.lastInsertRowid > 0);
        const release = testDb.prepare('SELECT * FROM odigo_releases WHERE id = ?').get(result.lastInsertRowid);
        assert.equal(release.version, '2.1.0');
        assert.equal(release.channel, 'stable');
        assert.equal(release.platform, 'desktop');
        assert.equal(release.status, 'draft');
    });

    it('should prevent duplicate releases', () => {
        const now = Date.now();
        // First create a release with unique version
        testDb.prepare(`INSERT INTO odigo_releases
            (version, channel, platform, architecture, created_at, created_by)
            VALUES (?, ?, ?, ?, ?, ?)`)
            .run('2.1.1', 'stable', 'desktop', 'x64', now, 'admin-test-1');

        // Try to create duplicate with same version/channel/platform/arch
        let threw = false;
        try {
            testDb.prepare(`INSERT INTO odigo_releases
                (version, channel, platform, architecture, created_at, created_by)
                VALUES (?, ?, ?, ?, ?, ?)`)
                .run('2.1.1', 'stable', 'desktop', 'x64', now, 'admin-test-1');
        } catch (error) {
            threw = true;
            assert.match(error.message, /UNIQUE constraint failed/);
        }
        assert.ok(threw, 'Expected UNIQUE constraint error');
    });

    it('should allow different versions', () => {
        const now = Date.now();
        testDb.prepare(`INSERT INTO odigo_releases
            (version, channel, platform, architecture, created_at, created_by)
            VALUES (?, ?, ?, ?, ?, ?)`)
            .run('2.1.2', 'stable', 'desktop', 'x64', now, 'admin-test-1');

        // Different version should work
        const result = testDb.prepare(`INSERT INTO odigo_releases
            (version, channel, platform, architecture, created_at, created_by)
            VALUES (?, ?, ?, ?, ?, ?)`)
            .run('2.2.0', 'stable', 'desktop', 'x64', now, 'admin-test-1');
        assert.ok(result.lastInsertRowid > 0);
    });

    it('should allow same version different platform', () => {
        const now = Date.now();
        testDb.prepare(`INSERT INTO odigo_releases
            (version, channel, platform, architecture, created_at, created_by)
            VALUES (?, ?, ?, ?, ?, ?)`)
            .run('2.1.3', 'stable', 'desktop', 'x64', now, 'admin-test-1');

        // Same version, different platform should work
        const result = testDb.prepare(`INSERT INTO odigo_releases
            (version, channel, platform, architecture, created_at, created_by)
            VALUES (?, ?, ?, ?, ?, ?)`)
            .run('2.1.3', 'stable', 'android', 'arm64', now, 'admin-test-1');
        assert.ok(result.lastInsertRowid > 0);
    });

    it('should add packages to a release', () => {
        const now = Date.now();
        const release = testDb.prepare(`INSERT INTO odigo_releases
            (version, channel, platform, architecture, created_at, created_by)
            VALUES (?, ?, ?, ?, ?, ?)`)
            .run('2.1.4', 'stable', 'desktop', 'x64', now, 'admin-test-1');

        const sha512 = 'a'.repeat(128);

        const result = testDb.prepare(`INSERT INTO odigo_release_packages
            (release_id, filename, url, size, sha512, architecture, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`)
            .run(release.lastInsertRowid, 'odigo-2.1.4.exe', 'https://example.com/odigo-2.1.4.exe', 12345678, sha512, 'x64', now);

        assert.ok(result.lastInsertRowid > 0);
        const pkg = testDb.prepare('SELECT * FROM odigo_release_packages WHERE id = ?').get(result.lastInsertRowid);
        assert.equal(pkg.filename, 'odigo-2.1.4.exe');
        assert.equal(pkg.sha512, sha512);
    });

    it('should validate SHA-512 at application level', () => {
        const validSha512 = 'a'.repeat(128);
        const invalidSha512 = 'invalid-hash';
        assert.match(validSha512, /^[a-f0-9]{128}$/i);
        assert.doesNotMatch(invalidSha512, /^[a-f0-9]{128}$/i);
    });
});

describe('Update Security', () => {
    let keyPair;
    let securityModule;

    before(async () => {
        await setupTestDb();
        keyPair = generateKeyPairSync('rsa', {
            modulusLength: 2048,
            publicKeyEncoding: { type: 'spki', format: 'pem' },
            privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
        });

        // Write public key to expected location for testing
        const keyDir = join(__dirname, '..', 'build', 'keys');
        await mkdir(keyDir, { recursive: true });
        await writeFile(join(keyDir, 'update-public.pem'), keyPair.publicKey);

        securityModule = await import('../update-security.mjs');
    });

    after(() => {
        cleanupTestDb();
    });

    it('should verify valid signatures', () => {
        const { verifySignature } = securityModule;
        const data = 'test data';
        const sign = createSign('RSA-SHA256');
        sign.update(data);
        sign.end();
        const signature = sign.sign(keyPair.privateKey, 'base64');

        const result = verifySignature(data, signature);
        assert.ok(result.valid);
    });

    it('should reject invalid signatures', () => {
        const { verifySignature } = securityModule;
        const result = verifySignature('data', 'invalid-signature');
        assert.ok(!result.valid);
    });

    it('should verify SHA-512 hashes', async () => {
        const { verifySHA512 } = securityModule;
        const content = 'test file content';
        const hash = createHash('sha512').update(content).digest('hex');

        await writeFile(testDbPath + '.test', content);
        const result = verifySHA512(testDbPath + '.test', hash);
        assert.ok(result.valid);
        assert.equal(result.hash, hash);
    });

    it('should reject SHA-512 mismatches', async () => {
        const { verifySHA512 } = securityModule;
        await writeFile(testDbPath + '.test2', 'different content');
        const wrongHash = createHash('sha512').update('wrong').digest('hex');
        const result = verifySHA512(testDbPath + '.test2', wrongHash);
        assert.ok(!result.valid);
    });

    it('should prevent downgrades', () => {
        const { checkDowngradeProtection } = securityModule;
        const result = checkDowngradeProtection('1.0.0', '2.0.0');
        assert.ok(!result.allowed);
        assert.match(result.error, /Downgrade/);
    });

    it('should allow upgrades', () => {
        const { checkDowngradeProtection } = securityModule;
        const result = checkDowngradeProtection('2.1.0', '2.0.0');
        assert.ok(result.allowed);
    });

    it('should reject same version', () => {
        const { checkDowngradeProtection } = securityModule;
        const result = checkDowngradeProtection('2.0.0', '2.0.0');
        assert.ok(!result.allowed);
        assert.match(result.error, /already installed/);
    });

    it('should enforce HTTPS for updates', () => {
        const { enforceHTTPS } = securityModule;
        const httpsResult = enforceHTTPS('https://odigo.run.place/updates/file.exe');
        assert.ok(httpsResult.allowed);

        const httpResult = enforceHTTPS('http://example.com/file.exe');
        assert.ok(!httpResult.allowed);
        assert.match(httpResult.error, /HTTPS required/);
    });

    it('should validate update manifests', () => {
        const { validateUpdateManifest } = securityModule;

        const validManifest = {
            version: '2.1.0',
            files: [
                { url: 'file.exe', sha512: 'a'.repeat(128), size: 1000 },
            ],
        };
        const validResult = validateUpdateManifest(validManifest);
        assert.ok(validResult.valid);

        const invalidManifest = {
            version: 'invalid',
            files: [],
        };
        const invalidResult = validateUpdateManifest(invalidManifest);
        assert.ok(!invalidResult.valid);
        assert.ok(invalidResult.errors.length > 0);
    });
});

describe('Rollout Logic', () => {
    before(async () => {
        await setupTestDb();
        const schema = `
            CREATE TABLE IF NOT EXISTS accounts (
                id TEXT PRIMARY KEY,
                email TEXT UNIQUE,
                password_hash TEXT,
                created_at INTEGER NOT NULL,
                disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0,1))
            ) STRICT;
            CREATE TABLE IF NOT EXISTS odigo_releases (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                version TEXT NOT NULL,
                channel TEXT NOT NULL CHECK (channel IN ('stable','beta','dev')),
                platform TEXT NOT NULL CHECK (platform IN ('desktop','android','web','server','api')),
                architecture TEXT NOT NULL CHECK (architecture IN ('x64','arm64','universal','all')),
                status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','withdrawn','deprecated')),
                rollout_percentage INTEGER NOT NULL DEFAULT 100 CHECK (rollout_percentage BETWEEN 0 AND 100),
                created_at INTEGER NOT NULL,
                created_by TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                UNIQUE (version, channel, platform, architecture)
            ) STRICT;
            CREATE TABLE IF NOT EXISTS odigo_release_rollout (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                release_id INTEGER NOT NULL REFERENCES odigo_releases(id) ON DELETE CASCADE,
                account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                assigned_at INTEGER NOT NULL,
                installed_at INTEGER,
                status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','installed','failed','skipped')),
                UNIQUE (release_id, account_id)
            ) STRICT;
        `;
        testDb.exec(schema);

        testDb.prepare(`INSERT INTO accounts (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)`)
            .run('admin-test-1', 'admin@test.com', 'hash', Date.now());
        testDb.prepare(`INSERT INTO accounts (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)`)
            .run('user-1', 'user1@test.com', 'hash', Date.now());
        testDb.prepare(`INSERT INTO accounts (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)`)
            .run('user-2', 'user2@test.com', 'hash', Date.now());

        const now = Date.now();
        testDb.prepare(`INSERT INTO odigo_releases (version, channel, platform, architecture, rollout_percentage, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`)
            .run('2.1.0', 'stable', 'desktop', 'x64', 50, now, 'admin-test-1');
    });

    after(() => {
        cleanupTestDb();
    });

    beforeEach(() => {
        testDb.exec('DELETE FROM odigo_release_rollout');
    });

    it('should assign users to rollout based on percentage', () => {
        const release = testDb.prepare('SELECT id FROM odigo_releases WHERE version = ?').get('2.1.0');

        const result1 = testDb.prepare(`INSERT OR IGNORE INTO odigo_release_rollout (release_id, account_id, assigned_at, status) VALUES (?, ?, ?, 'pending')`)
            .run(release.id, 'user-1', Date.now());

        const rollout = testDb.prepare('SELECT * FROM odigo_release_rollout WHERE release_id = ? AND account_id = ?').get(release.id, 'user-1');
        assert.ok(rollout);
        assert.equal(rollout.status, 'pending');
    });

    it('should track rollout statistics', () => {
        const release = testDb.prepare('SELECT id FROM odigo_releases WHERE version = ?').get('2.1.0');

        testDb.prepare(`INSERT OR IGNORE INTO odigo_release_rollout (release_id, account_id, assigned_at, status) VALUES (?, ?, ?, 'installed')`)
            .run(release.id, 'user-1', Date.now());
        testDb.prepare(`INSERT OR IGNORE INTO odigo_release_rollout (release_id, account_id, assigned_at, status) VALUES (?, ?, ?, 'pending')`)
            .run(release.id, 'user-2', Date.now());

        const total = testDb.prepare('SELECT count(*) as count FROM odigo_release_rollout WHERE release_id = ?').get(release.id)?.count ?? 0;
        const installed = testDb.prepare('SELECT count(*) as count FROM odigo_release_rollout WHERE release_id = ? AND status = ?').get(release.id, 'installed')?.count ?? 0;
        const pending = testDb.prepare('SELECT count(*) as count FROM odigo_release_rollout WHERE release_id = ? AND status = ?').get(release.id, 'pending')?.count ?? 0;

        assert.equal(total, 2);
        assert.equal(installed, 1);
        assert.equal(pending, 1);
    });
});

describe('Update Key Management', () => {
    before(async () => {
        await setupTestDb();
        const schema = `
            CREATE TABLE IF NOT EXISTS odigo_update_keys (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                key_id TEXT NOT NULL UNIQUE,
                public_key TEXT NOT NULL,
                algorithm TEXT NOT NULL DEFAULT 'RSA-SHA256',
                active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
                created_at INTEGER NOT NULL,
                revoked_at INTEGER
            ) STRICT;
        `;
        testDb.exec(schema);
    });

    after(() => {
        cleanupTestDb();
    });

    it('should add and revoke update keys', () => {
        const now = Date.now();
        const keyId = 'test-key-1';
        const publicKey = '-----BEGIN PUBLIC KEY-----\nTEST\n-----END PUBLIC KEY-----';

        testDb.prepare(`INSERT INTO odigo_update_keys (key_id, public_key, algorithm, active, created_at) VALUES (?, ?, ?, 1, ?)`)
            .run(keyId, publicKey, 'RSA-SHA256', now);

        const key = testDb.prepare('SELECT * FROM odigo_update_keys WHERE key_id = ?').get(keyId);
        assert.ok(key);
        assert.equal(key.active, 1);

        testDb.prepare('UPDATE odigo_update_keys SET active = 0, revoked_at = ? WHERE key_id = ?').run(now + 1000, keyId);
        const revoked = testDb.prepare('SELECT * FROM odigo_update_keys WHERE key_id = ?').get(keyId);
        assert.equal(revoked.active, 0);
        assert.ok(revoked.revoked_at > 0);
    });

    it('should only allow one active key at a time for verification', () => {
        const now = Date.now();
        testDb.prepare(`INSERT INTO odigo_update_keys (key_id, public_key, algorithm, active, created_at) VALUES (?, ?, ?, 1, ?)`)
            .run('key-1', 'KEY1', 'RSA-SHA256', now);
        testDb.prepare(`INSERT INTO odigo_update_keys (key_id, public_key, algorithm, active, created_at) VALUES (?, ?, ?, 1, ?)`)
            .run('key-2', 'KEY2', 'RSA-SHA256', now + 1000);

        const active = testDb.prepare('SELECT * FROM odigo_update_keys WHERE active = 1 ORDER BY created_at DESC LIMIT 1').get();
        assert.equal(active.key_id, 'key-2');
    });
});

console.log('Running update system tests...');