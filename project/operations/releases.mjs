import { readFileSync } from 'node:fs';

const definitions = JSON.parse(readFileSync(new URL('./settings.json', import.meta.url), 'utf8'));

export const releasesSchema = `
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
    CREATE INDEX IF NOT EXISTS releases_channel_platform ON odigo_releases(channel, platform, architecture);
    CREATE INDEX IF NOT EXISTS releases_status ON odigo_releases(status);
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
    CREATE INDEX IF NOT EXISTS release_packages_release ON odigo_release_packages(release_id);
    CREATE TABLE IF NOT EXISTS odigo_release_rollout (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        release_id INTEGER NOT NULL REFERENCES odigo_releases(id) ON DELETE CASCADE,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        assigned_at INTEGER NOT NULL,
        installed_at INTEGER,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','installed','failed','skipped')),
        UNIQUE (release_id, account_id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS release_rollout_release ON odigo_release_rollout(release_id);
    CREATE INDEX IF NOT EXISTS release_rollout_account ON odigo_release_rollout(account_id);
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

const validChannels = ['stable', 'beta', 'dev'];
const validPlatforms = ['desktop', 'android', 'web', 'server', 'api'];
const validArchitectures = ['x64', 'arm64', 'universal', 'all'];
const validStatuses = ['draft', 'published', 'withdrawn', 'deprecated'];
const pageSize = 50;
const versionPattern = /^\d+\.\d+\.\d+$/;
const sha512Pattern = /^[a-f0-9]{128}$/i;
const packageFilenamePattern = /^[A-Za-z0-9._-]+$/;
const allowedReleaseFields = new Set(['release_notes', 'minimum_client_version', 'mandatory', 'rollout_percentage']);

function usable(key, value) {
    if (!Object.hasOwn(definitions, key)) return false;
    const definition = definitions[key];
    switch (typeof definition.value) {
        case 'boolean': return typeof value === 'boolean';
        case 'number': return Number.isInteger(value) && value >= definition.min && value <= definition.max;
        case 'string': return typeof value === 'string' && value.trim().length > 0 && value.length <= definition.maxLength;
        default: return false;
    }
}

export function openReleases(db, transaction, operations) {
    const findRole = db.prepare(`SELECT coalesce(r.role, 'member') AS role FROM accounts a
        LEFT JOIN odigo_admin_roles r ON r.account_id = a.id WHERE a.id = ? AND a.disabled = 0`);
    const role = id => findRole.get(id)?.role;
    const record = db.prepare('INSERT INTO odigo_admin_events (at,actor,action,target,details) VALUES (?,?,?,?,?)');

    return {
        releases: {
            create(actor, data) {
                if (role(actor) !== 'admin') return { status: 403 };
                const { version, channel, platform, architecture, release_notes, minimum_client_version, mandatory, rollout_percentage } = data;
                if (!version || !versionPattern.test(version)) return { status: 400, data: { error: 'Invalid version format (use MAJOR.MINOR.PATCH)' } };
                if (!validChannels.includes(channel)) return { status: 400, data: { error: 'Invalid channel' } };
                if (!validPlatforms.includes(platform)) return { status: 400, data: { error: 'Invalid platform' } };
                if (!validArchitectures.includes(architecture)) return { status: 400, data: { error: 'Invalid architecture' } };
                if (minimum_client_version !== undefined && !versionPattern.test(minimum_client_version)) return { status: 400, data: { error: 'Invalid minimum client version' } };
                if (mandatory !== undefined && typeof mandatory !== 'boolean' && mandatory !== 0 && mandatory !== 1) return { status: 400, data: { error: 'Invalid mandatory flag' } };
                if (rollout_percentage !== undefined && (!Number.isInteger(rollout_percentage) || rollout_percentage < 0 || rollout_percentage > 100)) return { status: 400, data: { error: 'Invalid rollout percentage' } };
                return transaction(() => {
                    const now = Date.now();
                    try {
                        const result = db.prepare(`INSERT INTO odigo_releases
                            (version, channel, platform, architecture, release_notes, minimum_client_version, mandatory, rollout_percentage, created_at, created_by)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
                            .run(version, channel, platform, architecture, release_notes ?? '', minimum_client_version ?? '1.0.0', mandatory ? 1 : 0, rollout_percentage ?? 100, now, actor);
                        const release = db.prepare('SELECT * FROM odigo_releases WHERE id = ?').get(result.lastInsertRowid);
                        record.run(now, actor, 'release.create', release.id, JSON.stringify(release));
                        return { status: 201, data: release };
                    } catch (error) {
                        if (error.message.includes('UNIQUE constraint failed')) {
                            return { status: 409, data: { error: 'Release already exists for this version/channel/platform/architecture' } };
                        }
                        throw error;
                    }
                });
            },
            list(actor, { channel, platform, architecture, status, limit = pageSize, before } = {}) {
                if (!role(actor)) return { status: 403 };
                let query = 'SELECT * FROM odigo_releases WHERE 1=1';
                const params = [];
                if (channel) { query += ' AND channel = ?'; params.push(channel); }
                if (platform) { query += ' AND platform = ?'; params.push(platform); }
                if (architecture) { query += ' AND architecture = ?'; params.push(architecture); }
                if (status) { query += ' AND status = ?'; params.push(status); }
                if (before) { query += ' AND id < ?'; params.push(before); }
                query += ' ORDER BY id DESC LIMIT ?';
                params.push(limit + 1);
                const rows = db.prepare(query).all(...params);
                return {
                    status: 200,
                    data: {
                        releases: rows.slice(0, limit).map(r => ({ ...r, packages: [] })),
                        next: rows.length > limit ? rows[limit - 1].id : null,
                    },
                };
            },
            get(actor, id) {
                if (!role(actor)) return { status: 403 };
                const release = db.prepare('SELECT * FROM odigo_releases WHERE id = ?').get(id);
                if (!release) return { status: 404 };
                const packages = db.prepare('SELECT * FROM odigo_release_packages WHERE release_id = ? ORDER BY created_at').all(id);
                return { status: 200, data: { ...release, packages } };
            },
            update(actor, id, data) {
                if (role(actor) !== 'admin') return { status: 403 };
                return transaction(() => {
                    const release = db.prepare('SELECT * FROM odigo_releases WHERE id = ?').get(id);
                    if (!release) return { status: 404 };
                    if (release.status !== 'draft') return { status: 409, data: { error: 'Only draft releases can be modified' } };
                    const fields = Object.keys(data).filter(k => allowedReleaseFields.has(k));
                    if (!fields.length) return { status: 200, data: release };
                    const setClause = fields.map(f => `${f} = ?`).join(', ');
                    const params = [...fields.map(f => data[f]), id];
                    db.prepare(`UPDATE odigo_releases SET ${setClause} WHERE id = ?`).run(...params);
                    const updated = db.prepare('SELECT * FROM odigo_releases WHERE id = ?').get(id);
                    const now = Date.now();
                    record.run(now, actor, 'release.update', id, JSON.stringify({ before: release, after: updated }));
                    return { status: 200, data: updated };
                });
            },
            publish(actor, id) {
                if (role(actor) !== 'admin') return { status: 403 };
                return transaction(() => {
                    const release = db.prepare('SELECT * FROM odigo_releases WHERE id = ?').get(id);
                    if (!release) return { status: 404 };
                    if (release.status !== 'draft') return { status: 409, data: { error: 'Only draft releases can be published' } };
                    const packages = db.prepare('SELECT * FROM odigo_release_packages WHERE release_id = ?').all(id);
                    if (!packages.length) return { status: 409, data: { error: 'Cannot publish release without packages' } };
                    const now = Date.now();
                    db.prepare('UPDATE odigo_releases SET status = ?, published_at = ? WHERE id = ?').run('published', now, id);
                    const published = { ...release, status: 'published', published_at: now };
                    record.run(now, actor, 'release.publish', id, JSON.stringify(published));
                    return { status: 200, data: published };
                });
            },
            withdraw(actor, id) {
                if (role(actor) !== 'admin') return { status: 403 };
                return transaction(() => {
                    const release = db.prepare('SELECT * FROM odigo_releases WHERE id = ?').get(id);
                    if (!release) return { status: 404 };
                    if (release.status !== 'published') return { status: 409, data: { error: 'Only published releases can be withdrawn' } };
                    const now = Date.now();
                    db.prepare('UPDATE odigo_releases SET status = ? WHERE id = ?').run('withdrawn', id);
                    const withdrawn = { ...release, status: 'withdrawn' };
                    record.run(now, actor, 'release.withdraw', id, JSON.stringify(withdrawn));
                    return { status: 200, data: withdrawn };
                });
            },
            deprecate(actor, id) {
                if (role(actor) !== 'admin') return { status: 403 };
                return transaction(() => {
                    const release = db.prepare('SELECT * FROM odigo_releases WHERE id = ?').get(id);
                    if (!release) return { status: 404 };
                    const now = Date.now();
                    db.prepare('UPDATE odigo_releases SET status = ? WHERE id = ?').run('deprecated', id);
                    const deprecated = { ...release, status: 'deprecated' };
                    record.run(now, actor, 'release.deprecate', id, JSON.stringify(deprecated));
                    return { status: 200, data: deprecated };
                });
            },
            delete(actor, id) {
                if (role(actor) !== 'admin') return { status: 403 };
                return transaction(() => {
                    const release = db.prepare('SELECT * FROM odigo_releases WHERE id = ?').get(id);
                    if (!release) return { status: 404 };
                    if (release.status !== 'draft') return { status: 409, data: { error: 'Only draft releases can be deleted' } };
                    const result = db.prepare('DELETE FROM odigo_releases WHERE id = ?').run(id);
                    if (result.changes === 0) return { status: 404 };
                    const now = Date.now();
                    record.run(now, actor, 'release.delete', id, JSON.stringify({ version: release.version, channel: release.channel, platform: release.platform }));
                    return { status: 200, data: { deleted: true } };
                });
            },
        },
        releasePackages: {
            add(actor, release_id, data) {
                if (role(actor) !== 'admin') return { status: 403 };
                return transaction(() => {
                    const release = db.prepare('SELECT * FROM odigo_releases WHERE id = ?').get(release_id);
                    if (!release) return { status: 404 };
                    if (release.status !== 'draft') return { status: 409, data: { error: 'Can only add packages to draft releases' } };
                    const { filename, url, size, sha512, signature, signature_algorithm, architecture } = data;
                    let parsedUrl;
                    try { parsedUrl = new URL(url); } catch { parsedUrl = null; }
                    if (!filename || !packageFilenamePattern.test(filename) || !parsedUrl || parsedUrl.protocol !== 'https:' || !Number.isSafeInteger(size) || size <= 0 || !sha512) return { status: 400, data: { error: 'Invalid package metadata' } };
                    if (!sha512Pattern.test(sha512)) return { status: 400, data: { error: 'Invalid SHA-512 hash' } };
                    if (!validArchitectures.includes(architecture)) return { status: 400, data: { error: 'Invalid architecture' } };
                    const now = Date.now();
                    try {
                        const result = db.prepare(`INSERT INTO odigo_release_packages
                            (release_id, filename, url, size, sha512, signature, signature_algorithm, architecture, created_at)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
                            .run(release_id, filename, url, size, sha512, signature ?? null, signature_algorithm ?? 'RSA-SHA256', architecture, now);
                        const pkg = db.prepare('SELECT * FROM odigo_release_packages WHERE id = ?').get(result.lastInsertRowid);
                        record.run(now, actor, 'release.package.add', release_id, JSON.stringify(pkg));
                        return { status: 201, data: pkg };
                    } catch (error) {
                        if (error.message.includes('UNIQUE constraint failed')) {
                            return { status: 409, data: { error: 'Package with this filename already exists for this release' } };
                        }
                        throw error;
                    }
                });
            },
            delete(actor, id) {
                if (role(actor) !== 'admin') return { status: 403 };
                return transaction(() => {
                    const pkg = db.prepare('SELECT * FROM odigo_release_packages WHERE id = ?').get(id);
                    if (!pkg) return { status: 404 };
                    const release = db.prepare('SELECT status FROM odigo_releases WHERE id = ?').get(pkg.release_id);
                    if (release?.status !== 'draft') return { status: 409, data: { error: 'Can only remove packages from draft releases' } };
                    db.prepare('DELETE FROM odigo_release_packages WHERE id = ?').run(id);
                    const now = Date.now();
                    record.run(now, actor, 'release.package.delete', pkg.release_id, JSON.stringify({ filename: pkg.filename }));
                    return { status: 200, data: { deleted: true } };
                });
            },
        },
        releaseRollout: {
            stats(actor, release_id) {
                if (!role(actor)) return { status: 403 };
                const release = db.prepare('SELECT * FROM odigo_releases WHERE id = ?').get(release_id);
                if (!release) return { status: 404 };
                const total = db.prepare('SELECT count(*) as count FROM odigo_release_rollout WHERE release_id = ?').get(release_id)?.count ?? 0;
                const installed = db.prepare('SELECT count(*) as count FROM odigo_release_rollout WHERE release_id = ? AND status = ?').get(release_id, 'installed')?.count ?? 0;
                const failed = db.prepare('SELECT count(*) as count FROM odigo_release_rollout WHERE release_id = ? AND status = ?').get(release_id, 'failed')?.count ?? 0;
                const pending = db.prepare('SELECT count(*) as count FROM odigo_release_rollout WHERE release_id = ? AND status = ?').get(release_id, 'pending')?.count ?? 0;
                const skipped = db.prepare('SELECT count(*) as count FROM odigo_release_rollout WHERE release_id = ? AND status = ?').get(release_id, 'skipped')?.count ?? 0;
                return {
                    status: 200,
                    data: { total, installed, failed, pending, skipped, rollout_percentage: release.rollout_percentage },
                };
            },
        },
        updateKeys: {
            list(actor) {
                if (role(actor) !== 'admin') return { status: 403 };
                const keys = db.prepare('SELECT id, key_id, algorithm, active, created_at, revoked_at FROM odigo_update_keys ORDER BY created_at DESC').all();
                return { status: 200, data: keys };
            },
            add(actor, data) {
                if (role(actor) !== 'admin') return { status: 403 };
                const { key_id, public_key, algorithm = 'RSA-SHA256' } = data;
                if (!key_id || !public_key) return { status: 400, data: { error: 'Missing key_id or public_key' } };
                return transaction(() => {
                    const now = Date.now();
                    try {
                        db.prepare(`INSERT INTO odigo_update_keys (key_id, public_key, algorithm, active, created_at)
                            VALUES (?, ?, ?, 1, ?)`).run(key_id, public_key, algorithm, now);
                        const key = db.prepare('SELECT id, key_id, algorithm, active, created_at, revoked_at FROM odigo_update_keys WHERE key_id = ?').get(key_id);
                        record.run(now, actor, 'update_key.add', key_id, JSON.stringify({ key_id, algorithm }));
                        return { status: 201, data: key };
                    } catch (error) {
                        if (error.message.includes('UNIQUE constraint failed')) {
                            return { status: 409, data: { error: 'Key ID already exists' } };
                        }
                        throw error;
                    }
                });
            },
            revoke(actor, key_id) {
                if (role(actor) !== 'admin') return { status: 403 };
                return transaction(() => {
                    const key = db.prepare('SELECT * FROM odigo_update_keys WHERE key_id = ?').get(key_id);
                    if (!key) return { status: 404 };
                    const now = Date.now();
                    db.prepare('UPDATE odigo_update_keys SET active = 0, revoked_at = ? WHERE key_id = ?').run(now, key_id);
                    record.run(now, actor, 'update_key.revoke', key_id, '{}');
                    return { status: 200, data: { revoked: true } };
                });
            },
        },
    };
}
