import { openCallPush } from './operations/call-push.mjs';
import { callDiagnostics, migrateCalls, openCalls } from './operations/livekit-calls.mjs';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, sign, verify } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { filters, finderVisibility, normalizePresenceStatus, offlineStatus, presenceStatuses } from './radar-filters.mjs';
import { maxAvatarId } from './radar-avatars.mjs';
import { openOperations, operationsSchema, releasesSchema } from './operations/admin.mjs';
import { accountTypeColumn, migrateBotAccounts } from './operations/bots.mjs';
import { migrateBotPersonalities } from './operations/bot-personalities.mjs';
import { migrateAiMessaging, migrateConversationTakeovers, openAiMessaging } from './operations/ai-messaging.mjs';
import { migrateAiProviders, migrateAiCredentials } from './operations/ai-providers.mjs';
import { migrateLegacyUsers } from './radar-user-migration.mjs';
import { migrateMessagePush, openMessagePush } from './operations/message-push.mjs';

export const profileFields = ['id', 'name', 'topic', 'avatar_id', 'visibility', ...Object.keys(filters)];
const editableFields = new Set(profileFields.filter(field => field !== 'id' && field !== 'name'));
const profileProjection = profileFields.join(', ');
const activeSessionOwners = 'SELECT owner_id FROM sessions WHERE last_used >= ?';
const availableBotOwners = `SELECT b.account_id FROM odigo_bot_profiles b
    JOIN odigo_ai_settings ai ON ai.id=1
    WHERE b.ai_enabled=1 AND b.management_active=1 AND json_extract(ai.config,'$.global_enabled')=1
    AND odigo_bot_available(b.schedule_settings,unixepoch('subsec')*1000)`;
const schemaVersion = 13;
const validChannels = ['stable', 'beta', 'dev'];
const validPlatforms = ['desktop', 'android', 'web', 'server', 'api'];
const validArchitectures = ['x64', 'arm64', 'universal', 'all'];
const validStatuses = ['draft', 'published', 'withdrawn', 'deprecated'];

export function databasePath() {
    if (process.env.RADAR_DB_PATH === ':memory:') return ':memory:';
    const directory = process.env.LOCALAPPDATA
        ? join(process.env.LOCALAPPDATA, 'RadarChat', 'data')
        : join(homedir(), '.radar-chat');
    return resolve(process.env.RADAR_DB_PATH || join(directory, 'radar-chat.sqlite'));
}

const profileTable = name => `
    CREATE TABLE IF NOT EXISTS ${name} (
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
        avatar_id INTEGER CHECK (avatar_id BETWEEN 1 AND ${maxAvatarId}),
        last_seen INTEGER
    ) STRICT;
`;

const messageTable = name => `
    CREATE TABLE IF NOT EXISTS ${name} (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sender_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        recipient_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        body TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 1000),
        created_at INTEGER NOT NULL,
        client_request_id TEXT,
        UNIQUE (sender_id, client_request_id),
        CHECK (sender_id <> recipient_id)
    ) STRICT;
`;
const messageIndexes = `
    CREATE INDEX IF NOT EXISTS messages_from ON messages(sender_id,id DESC);
    CREATE INDEX IF NOT EXISTS messages_to ON messages(recipient_id,id DESC);
`;

// STRICT SQLite stores booleans as checked integers.
const accountFlag = name => `${name} INTEGER NOT NULL DEFAULT 0 CHECK (${name} IN (0,1))`;

const schema = `
    CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE,
        password_hash TEXT,
        created_at INTEGER NOT NULL,
        disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0,1)),
        ${accountTypeColumn}
    ) STRICT;
    ${profileTable('profiles')}
    CREATE INDEX IF NOT EXISTS profiles_presence ON profiles(last_seen);
    ${messageTable('messages')}
    ${messageIndexes}
    CREATE TABLE IF NOT EXISTS archives (
        owner_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        peer_id TEXT NOT NULL,
        archived_at INTEGER NOT NULL,
        PRIMARY KEY (owner_id, peer_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS message_reads (
        owner_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        PRIMARY KEY (owner_id, message_id)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS reads_message ON message_reads(message_id);
    CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        last_used INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS sessions_last_used ON sessions(last_used);
    CREATE TABLE IF NOT EXISTS changes (
        owner_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS login_limits (
        key TEXT PRIMARY KEY,
        window_start INTEGER NOT NULL,
        attempts INTEGER NOT NULL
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

function tokenHash(token) {
    return createHash('sha256').update(token).digest('hex');
}

export function openRadarStore(filename = databasePath(), { requireExisting = false, requireCurrent = false } = {}) {
    const configured = filename === databasePath() && filename !== ':memory:';
    if (requireExisting && (!configured || !statSync(filename, { throwIfNoEntry: false })?.isFile())) {
        throw new Error('RADAR_DB_PATH must point to an existing SQLite database.');
    }
    if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
    const db = new DatabaseSync(filename);
    try {
        if (filename !== ':memory:' && process.platform !== 'win32') chmodSync(filename, 0o600);
        // Replacing profiles must not cascade to messages, sessions, or archives.
        db.exec('PRAGMA foreign_keys = OFF; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
        db.exec('BEGIN IMMEDIATE');
        const version = db.prepare('PRAGMA user_version').get().user_version;
        if (requireCurrent && version !== schemaVersion) throw new Error('SQLite schema must be migrated by the application first.');
        if (version > schemaVersion) throw new Error('Nepodržana verzija SQLite baze.');
        if (requireExisting && version === 0) throw new Error('Configured SQLite database has no recognized schema.');
        if (version > 0 && version < schemaVersion && !configured) {
            throw new Error('Set RADAR_DB_PATH to the existing active SQLite database before migrating accounts.');
        }
        if (version === 0) db.exec(schema);
        if (version === 1 && !db.prepare('PRAGMA table_info(accounts)').all().some(column => column.name === 'disabled')) {
            db.exec('ALTER TABLE accounts ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0,1))');
        }
        if (version === 1 || version === 2) {
            const previousFields = profileFields.filter(field => !['relationship', 'visibility'].includes(field)).join(', ');
            db.exec(`
                ${profileTable('profiles_next')}
                INSERT INTO profiles_next (${previousFields}, last_seen)
                    SELECT ${previousFields}, last_seen FROM profiles;
                DROP TABLE profiles;
                ALTER TABLE profiles_next RENAME TO profiles;
                CREATE INDEX profiles_presence ON profiles(last_seen);
            `);
            if (db.prepare('PRAGMA foreign_key_check').get()) {
                throw new Error('Nadogradnja galerije bi narušila veze u SQLite bazi.');
            }
        }
        if (version === 3) {
            db.exec(`ALTER TABLE profiles ADD COLUMN relationship TEXT NOT NULL DEFAULT '';
                ALTER TABLE profiles ADD COLUMN visibility INTEGER NOT NULL DEFAULT 1 CHECK (visibility IN (1,2));`);
        }
        if (version > 0 && version < 4) {
            db.prepare('UPDATE profiles SET status = ? WHERE status = ?').run(normalizePresenceStatus('Zauzet'), 'Zauzet');
        }
        if (version === 4) {
            db.exec(`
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
            `);
        }
        // Additive table. Older Classic builds can still open this database.
        db.exec(`
            CREATE TABLE IF NOT EXISTS mobile_contacts (
                owner_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
                peer_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
                PRIMARY KEY (owner_id, peer_id),
                CHECK (owner_id <> peer_id)
            ) STRICT;
            CREATE INDEX IF NOT EXISTS mobile_contacts_peer ON mobile_contacts(peer_id);
            CREATE TABLE IF NOT EXISTS mobile_contact_groups (
                owner_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
                id TEXT NOT NULL,
                name TEXT NOT NULL COLLATE NOCASE CHECK (length(name) BETWEEN 1 AND 40),
                PRIMARY KEY (owner_id, id),
                UNIQUE (owner_id, name)
            ) STRICT;
            CREATE TABLE IF NOT EXISTS mobile_contact_group_members (
                owner_id TEXT NOT NULL,
                group_id TEXT NOT NULL,
                peer_id TEXT NOT NULL,
                PRIMARY KEY (owner_id, group_id, peer_id),
                FOREIGN KEY (owner_id, group_id) REFERENCES mobile_contact_groups(owner_id, id) ON DELETE CASCADE,
                FOREIGN KEY (owner_id, peer_id) REFERENCES mobile_contacts(owner_id, peer_id) ON DELETE CASCADE
            ) STRICT;
            CREATE INDEX IF NOT EXISTS mobile_contact_group_peer ON mobile_contact_group_members(owner_id, peer_id);
        `);
        db.exec(`
            CREATE TABLE IF NOT EXISTS remembered_logins (
                token_hash TEXT PRIMARY KEY,
                owner_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                expires_at INTEGER NOT NULL
            ) STRICT;
            CREATE INDEX IF NOT EXISTS remembered_logins_owner ON remembered_logins(owner_id);
        `);
        db.exec(operationsSchema);
        if (version > 0 && version < 4) db.exec(releasesSchema);
        const migration = version > 0 && version < 6
            ? migrateLegacyUsers(db, messageTable('messages_next'), messageIndexes, accountFlag)
            : null;
        if (version < 7) migrateBotAccounts(db, version);
        if (version < 8) migrateAiProviders(db);
        if (version < 9) migrateAiMessaging(db);
        if (version < 10) migrateAiCredentials(db);
        if (version < 11) migrateConversationTakeovers(db);
        if (version < 12) migrateBotPersonalities(db);
        if (version < 13) migrateMessagePush(db);
        migrateCalls(db);
        if (version !== schemaVersion) db.exec(`PRAGMA user_version = ${schemaVersion}`);
        db.exec('COMMIT; PRAGMA foreign_keys = ON;');
        if (migration) console.info('User migration:', JSON.stringify(migration));
    } catch (error) {
        db.close();
        throw error;
    }

    const transaction = (action, write = true) => {
        db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
        try {
            const result = action();
            db.exec('COMMIT');
            return result;
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
    };
    const bump = db.prepare(`INSERT INTO changes (owner_id, revision) VALUES (?, 1)
        ON CONFLICT(owner_id) DO UPDATE SET revision = revision + 1`);
    const bumpPresence = db.prepare(`INSERT INTO changes (owner_id, revision)
        SELECT id, 1 FROM profiles WHERE id = ? OR id IN (${activeSessionOwners})
        ON CONFLICT(owner_id) DO UPDATE SET revision = revision + 1`);
    function createAccount({ id, email = null, name, gender = '', passwordHash = null }) {
        const inserted = db.prepare(`INSERT INTO accounts (id, email, password_hash, created_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(email) DO NOTHING`).run(id, email, passwordHash, Date.now());
        if (!inserted.changes) return false;
        db.prepare('INSERT INTO profiles (id, name, gender) VALUES (?, ?, ?)').run(id, name, gender);
        return true;
    }
    const operations = openOperations(db, transaction, bumpPresence, createAccount);
    const sessionIdle = () => operations.settings().values.sessionIdleMinutes * 60_000;
    const callPush = openCallPush(db, transaction, sessionIdle);
    const calls = openCalls(db, transaction, callPush.dispatch, () => operations.settings().values);
    operations.callDiagnostics = callDiagnostics(db);
    const push = openMessagePush(db, transaction, sessionIdle);
    operations.messagePush = push;
    const listGroups = owner => db.prepare(`SELECT g.id, g.name, m.peer_id
        FROM mobile_contact_groups g LEFT JOIN mobile_contact_group_members m
        ON m.owner_id = g.owner_id AND m.group_id = g.id
        WHERE g.owner_id = ? ORDER BY g.name, g.id, m.peer_id`).all(owner);

    const profile = db.prepare(`SELECT ${profileProjection} FROM profiles WHERE id = ?`);
    const newMessage = db.prepare(`INSERT INTO messages
        (sender_id, recipient_id, body, created_at, client_request_id)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(sender_id, client_request_id) DO NOTHING`);
    const unarchive = db.prepare('DELETE FROM archives WHERE owner_id = ? AND peer_id = ?');
    function persistMessage(owner, peer, text, now, requestId) {
        const inserted = newMessage.run(owner, peer, text, now, requestId);
        if (!inserted.changes) return null;
        unarchive.run(peer, owner);
        bump.run(peer);
        bump.run(owner);
        const id = Number(inserted.lastInsertRowid);
        push.enqueue(id, peer, now);
        return id;
    }
    const messaging = openAiMessaging(db, transaction, {
        ai: operations.ai, settings: operations.settings, sessionIdle, persistMessage,
        wakePresence: (id, since) => bumpPresence.run(id, since), audit: operations.auditAction, role: operations.role,
    });
    operations.aiMessaging = messaging;
    const readWhere = 'm.id <= ? AND m.recipient_id = ? AND m.sender_id = ?';

    return {
        push,
        subscribePush(owner, session, device, token, preview) {
            return push.subscribe(owner, tokenHash(session), device, token, preview);
        },
        operations,
        close: () => db.close(),
        health: () => db.prepare('SELECT 1 AS ok').get().ok === 1,
        readSnapshot: action => transaction(action, false),
        profile: id => profile.get(id),
        account: email => db.prepare('SELECT id,password_hash FROM accounts WHERE email = ? AND disabled = 0').get(email),
        upgradePassword: (id, previous, hash) => db.prepare(
            'UPDATE accounts SET password_hash = ? WHERE id = ? AND password_hash = ?').run(hash, id, previous),
        register({ id, email, name, gender = '', passwordHash }) {
            return transaction(() => {
                return createAccount({ id, email, name, gender, passwordHash }) ? profile.get(id) : null;
            });
        },
        countAttempt(key, max, windowMs) {
            const now = Date.now();
            const { attempts } = db.prepare(`INSERT INTO login_limits VALUES (?, ?, 1)
                ON CONFLICT(key) DO UPDATE SET
                    attempts = CASE WHEN window_start <= ? THEN 1 ELSE min(attempts + 1, ?) END,
                    window_start = CASE WHEN window_start <= ? THEN excluded.window_start ELSE window_start END
                RETURNING attempts`).get(key, now, now - windowMs, max + 1, now - windowMs);
            if (attempts === 1) db.prepare('DELETE FROM login_limits WHERE window_start < ?').run(now - 86400000);
            return attempts <= max;
        },
        createSession(id, impersonated = false, impersonator = null) {
            const token = (impersonated ? 'imp.' : '') + randomBytes(32).toString('base64url');
            const now = Date.now();
            db.prepare('DELETE FROM sessions WHERE last_used < ?').run(now - sessionIdle());
            db.prepare('INSERT INTO sessions (token_hash,owner_id,last_used,impersonated,impersonator_id) VALUES (?,?,?,?,?)')
                .run(tokenHash(token), id, now, Number(impersonated), impersonator);
            return token;
        },
        getSession(token) {
            if (!token || !/^(?:imp\.)?[\w-]{43}$/.test(token)) return null;
            const now = Date.now();
            return db.prepare('SELECT owner_id AS id FROM sessions JOIN accounts ON accounts.id = sessions.owner_id WHERE token_hash = ? AND last_used >= ? AND disabled = 0')
                .get(tokenHash(token), now - sessionIdle()) ?? null;
        },
        touchSession(token) {
            const now = Date.now();
            db.prepare('UPDATE sessions SET last_used = ? WHERE token_hash = ? AND last_used BETWEEN ? AND ?')
                .run(now, tokenHash(token), now - sessionIdle(), now - 15000);
        },
        logout(token) {
            if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(token));
        },
        rememberLogin(id, maxAge) {
            const token = randomBytes(32).toString('base64url');
            const now = Date.now();
            db.prepare('DELETE FROM remembered_logins WHERE expires_at <= ?').run(now);
            db.prepare('INSERT INTO remembered_logins VALUES (?, ?, ?)').run(tokenHash(token), id, now + maxAge * 1000);
            return token;
        },
        rememberedAccount(token) {
            if (!token) return null;
            return db.prepare(`SELECT owner_id AS id FROM remembered_logins JOIN accounts ON accounts.id = owner_id
                WHERE token_hash = ? AND expires_at > ? AND disabled = 0`).get(tokenHash(token), Date.now()) ?? null;
        },
        forgetLogin(token) {
            if (token) db.prepare('DELETE FROM remembered_logins WHERE token_hash = ?').run(tokenHash(token));
        },
        touchPresence(id) {
            const now = Date.now();
            db.prepare('UPDATE profiles SET last_seen = ? WHERE id = ? AND (last_seen IS NULL OR last_seen < ?)')
                .run(now, id, now - operations.settings().values.presenceWriteSeconds * 1000);
        },
        calls,
        callPush,
        canUseCalls(id) {
            return Boolean(db.prepare("SELECT 1 FROM accounts WHERE id = ? AND disabled = 0 AND account_type = 'human'").get(id));
        },
        activePeople() {
            return db.prepare(`SELECT ${profileFields.map(key => 'p.' + key).join(', ')}, a.account_type,
                CASE WHEN a.account_type = 'bot' THEN b.custom_attributes END AS bot_attributes
                FROM profiles p JOIN accounts a ON a.id = p.id AND a.disabled = 0
                LEFT JOIN odigo_bot_profiles b ON b.account_id = a.id
                WHERE p.id IN (${activeSessionOwners} UNION ALL ${availableBotOwners})
                    AND p.status <> ? AND p.visibility = ? ORDER BY p.name,p.id`)
                .all(Date.now() - sessionIdle(), offlineStatus, finderVisibility.visible);
        },
        contacts(owner) {
            return db.prepare(`SELECT p.id, p.name, p.avatar_id, a.account_type,
                CASE WHEN (p.id IN (${activeSessionOwners}) OR (a.account_type='bot' AND p.id IN (${availableBotOwners}))) AND p.visibility = ? THEN p.status ELSE ? END AS status
                FROM mobile_contacts AS c JOIN profiles AS p ON p.id = c.peer_id
                JOIN accounts AS a ON a.id = p.id WHERE c.owner_id = ? AND a.disabled = 0
                ORDER BY p.name COLLATE NOCASE, p.id`)
                .all(Date.now() - sessionIdle(), finderVisibility.visible, offlineStatus, owner);
        },
        setContact(owner, peer, saved) {
            return transaction(() => {
                if (!saved) {
                    const result = db.prepare('DELETE FROM mobile_contacts WHERE owner_id = ? AND peer_id = ?').run(owner, peer);
                    if (result.changes) bump.run(owner);
                    return true;
                }
                if (!db.prepare('SELECT id FROM accounts WHERE id = ? AND disabled = 0').get(peer)) return false;
                const result = db.prepare('INSERT OR IGNORE INTO mobile_contacts VALUES (?, ?)').run(owner, peer);
                if (result.changes) bump.run(owner);
                return true;
            });
        },
        contactGroups(owner, change) {
            return change ? transaction(() => {
                const { action, id, name, peer, member } = change;
                let result;
                if (action === 'create' || action === 'rename') {
                    const duplicate = db.prepare(`SELECT id FROM mobile_contact_groups
                        WHERE owner_id = ? AND name = ? AND id <> ?`).get(owner, name, id);
                    if (duplicate) return { conflict: true };
                }
                if (action === 'create') {
                    result = db.prepare(`INSERT INTO mobile_contact_groups VALUES (?, ?, ?)`).run(owner, id, name);
                } else if (action === 'rename') {
                    result = db.prepare(`UPDATE mobile_contact_groups SET name = ? WHERE owner_id = ? AND id = ?`)
                        .run(name, owner, id);
                    if (!result.changes) return null;
                } else if (action === 'remove') {
                    result = db.prepare(`DELETE FROM mobile_contact_groups WHERE owner_id = ? AND id = ?`).run(owner, id);
                    if (!result.changes) return null;
                } else {
                    const group = db.prepare('SELECT 1 FROM mobile_contact_groups WHERE owner_id = ? AND id = ?').get(owner, id);
                    const contact = db.prepare('SELECT 1 FROM mobile_contacts WHERE owner_id = ? AND peer_id = ?').get(owner, peer);
                    if (!group || !contact) return null;
                    result = member
                        ? db.prepare('INSERT OR IGNORE INTO mobile_contact_group_members VALUES (?, ?, ?)').run(owner, id, peer)
                        : db.prepare(`DELETE FROM mobile_contact_group_members WHERE owner_id = ? AND group_id = ? AND peer_id = ?`)
                            .run(owner, id, peer);
                }
                if (result.changes) bump.run(owner);
                return listGroups(owner);
            }) : listGroups(owner);
        },
        updateProfile(id, changes) {
            const fields = Object.keys(changes).filter(field => editableFields.has(field));
            if (!fields.length) return profile.get(id);
            return transaction(() => {
                const previous = profile.get(id);
                const updated = db.prepare(`UPDATE profiles SET ${fields.map(field => `${field} = ?`).join(', ')}
                    WHERE id = ? RETURNING ${profileProjection}`).get(...fields.map(field => changes[field]), id);
                if (updated && (updated.status !== previous.status || updated.visibility !== previous.visibility)) {
                    bumpPresence.run(id, Date.now() - sessionIdle());
                }
                return updated;
            });
        },
        messages(owner, before = Number.MAX_SAFE_INTEGER, peer = null) {
            const pageSize = operations.settings().values.messagePageSize;
            let scope = '(m.sender_id = ? OR m.recipient_id = ?)';
            let participants = [owner, owner];
            if (peer) {
                scope = '((m.sender_id = ? AND m.recipient_id = ?) OR (m.sender_id = ? AND m.recipient_id = ?))';
                participants = [owner, peer, peer, owner];
            }
            const rows = db.prepare(`SELECT m.*, sender.name AS sender_name, sender.avatar_id AS sender_avatar,
                    recipient.name AS recipient_name, recipient.avatar_id AS recipient_avatar
                FROM messages m JOIN profiles sender ON sender.id = m.sender_id
                LEFT JOIN profiles recipient ON recipient.id = m.recipient_id
                WHERE m.id < ? AND ${scope} ORDER BY m.id DESC LIMIT ?`)
                .all(before, ...participants, pageSize + 1);
            return { rows: rows.slice(0, pageSize).reverse(), historyBefore: rows.length > pageSize ? rows[pageSize - 1].id : null };
        },
        changeTakeover(actor, token, body) {
            return messaging.takeoverAction(actor, tokenHash(token), body);
        },
        sendMessage(owner, peer, text, requestId, impersonationToken = null) {
            return transaction(() => {
                if (!db.prepare('SELECT 1 FROM accounts WHERE id = ? AND disabled = 0').get(peer)) return false;
                const now = Date.now();
                if (impersonationToken) {
                    if (requestId && db.prepare('SELECT 1 FROM messages WHERE sender_id=? AND client_request_id=?')
                        .get(owner, requestId)) return true;
                    const status = messaging.manualTakeover(owner, peer, tokenHash(impersonationToken), now);
                    if (status !== 200) return status;
                }
                const id = persistMessage(owner, peer, text, now, requestId);
                if (id) messaging.enqueue(owner, peer, id, now);
                return true;
            });
        },
        unread(owner) {
            return db.prepare(`WITH incoming AS (
                SELECT id, sender_id AS peer FROM messages WHERE recipient_id = ?
            )
            SELECT incoming.peer, profile.name, profile.avatar_id, count(*) AS count, max(incoming.id) AS latestId
            FROM incoming LEFT JOIN profiles profile ON profile.id = incoming.peer
            WHERE NOT EXISTS (SELECT 1 FROM message_reads receipt WHERE receipt.owner_id = ? AND receipt.message_id = incoming.id)
            GROUP BY incoming.peer, profile.name, profile.avatar_id ORDER BY max(incoming.id)`).all(owner, owner);
        },
        markRead(owner, peer, through) {
            return transaction(() => {
                const { changes: affected } = db.prepare(`INSERT INTO message_reads (owner_id, message_id)
                    SELECT ?, m.id FROM messages m WHERE ${readWhere} ON CONFLICT DO NOTHING`)
                    .run(owner, through, owner, peer);
                if (affected) bump.run(owner);
                return affected;
            });
        },
        archived(owner) {
            return db.prepare('SELECT peer_id FROM archives WHERE owner_id = ?').all(owner).map(row => row.peer_id);
        },
        setArchived(owner, peer, archived) {
            transaction(() => {
                if (archived) db.prepare(`INSERT INTO archives VALUES (?, ?, ?)
                    ON CONFLICT(owner_id, peer_id) DO NOTHING`).run(owner, peer, Date.now());
                else unarchive.run(owner, peer);
                bump.run(owner);
            });
        },
        revision: owner => db.prepare('SELECT revision FROM changes WHERE owner_id = ?').get(owner)?.revision ?? 0,
        importSnapshot(snapshot) {
            const groups = [
                ['accounts', ['id', 'email', 'password_hash', 'created_at', 'disabled']],
                ['profiles', profileFields],
                ['messages', ['id', 'sender_id', 'recipient_id', 'body', 'created_at', 'client_request_id']],
                ['archives', ['owner_id', 'peer_id', 'archived_at']],
                ['message_reads', ['owner_id', 'message_id']],
            ];
            return transaction(() => {
                if (db.prepare('SELECT 1 FROM accounts LIMIT 1').get()) {
                    throw new Error('Uvoz zahteva praznu ciljnu bazu. Postojeći podaci su sačuvani.');
                }
                for (const [table, columns] of groups) {
                    const insert = db.prepare(`INSERT INTO ${table} (${columns.join(',')})
                        VALUES (${columns.map(() => '?').join(',')})`);
                    for (const row of snapshot[table]) {
                        const values = { ...row };
                        if (table === 'profiles') {
                            values.status = normalizePresenceStatus(row.status) ?? presenceStatuses[0].label;
                            values.relationship ??= '';
                            values.visibility ??= finderVisibility.visible;
                        }
                        if (table === 'accounts') {
                            values.disabled = Number(row.disabled ?? false);
                        }
                        insert.run(...columns.map(column => values[column] ?? null));
                    }
                }
                const markBot = db.prepare("UPDATE accounts SET account_type = 'bot' WHERE id = ?");
                for (const account of snapshot.accounts) {
                    if (account.account_type === 'bot' || (account.account_type == null && [true, 1].includes(account.is_demo))) {
                        markBot.run(account.id);
                    }
                }
                if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Uvoz ne prolazi proveru veza između podataka.');
                return Object.fromEntries(groups.map(([table]) => [table, db.prepare(`SELECT count(*) AS count FROM ${table}`).get().count]));
            });
        },
        releases: {
            create(data) {
                return transaction(() => {
                    const { version, channel, platform, architecture, release_notes, minimum_client_version, mandatory, rollout_percentage, created_by } = data;
                    if (!validChannels.includes(channel)) throw new Error('Invalid channel');
                    if (!validPlatforms.includes(platform)) throw new Error('Invalid platform');
                    if (!validArchitectures.includes(architecture)) throw new Error('Invalid architecture');
                    const now = Date.now();
                    const result = db.prepare(`INSERT INTO odigo_releases
                        (version, channel, platform, architecture, release_notes, minimum_client_version, mandatory, rollout_percentage, created_at, created_by)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
                        .run(version, channel, platform, architecture, release_notes ?? '', minimum_client_version ?? '1.0.0', mandatory ? 1 : 0, rollout_percentage ?? 100, now, created_by);
                    return { id: result.lastInsertRowid, ...data, created_at: now, status: 'draft' };
                });
            },
            get(id) {
                return db.prepare('SELECT * FROM odigo_releases WHERE id = ?').get(id);
            },
            getByVersionChannelPlatform(version, channel, platform, architecture) {
                return db.prepare('SELECT * FROM odigo_releases WHERE version = ? AND channel = ? AND platform = ? AND architecture = ?')
                    .get(version, channel, platform, architecture);
            },
            list({ channel, platform, architecture, status, limit = 50, before } = {}) {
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
                return { releases: rows.slice(0, limit), next: rows.length > limit ? rows[limit - 1].id : null };
            },
            update(id, data) {
                return transaction(() => {
                    const fields = Object.keys(data).filter(k => !['id', 'created_at', 'created_by', 'published_at'].includes(k));
                    if (!fields.length) return this.get(id);
                    const setClause = fields.map(f => `${f} = ?`).join(', ');
                    const params = [...fields.map(f => data[f]), id];
                    db.prepare(`UPDATE odigo_releases SET ${setClause} WHERE id = ?`).run(...params);
                    return this.get(id);
                });
            },
            publish(id, actor) {
                return transaction(() => {
                    const release = this.get(id);
                    if (!release) throw new Error('Release not found');
                    if (release.status !== 'draft') throw new Error('Only draft releases can be published');
                    const now = Date.now();
                    db.prepare('UPDATE odigo_releases SET status = ?, published_at = ? WHERE id = ?').run('published', now, id);
                    return { ...release, status: 'published', published_at: now };
                });
            },
            withdraw(id, actor) {
                return transaction(() => {
                    const release = this.get(id);
                    if (!release) throw new Error('Release not found');
                    if (release.status !== 'published') throw new Error('Only published releases can be withdrawn');
                    db.prepare('UPDATE odigo_releases SET status = ? WHERE id = ?').run('withdrawn', id);
                    return { ...release, status: 'withdrawn' };
                });
            },
            deprecate(id, actor) {
                return transaction(() => {
                    const release = this.get(id);
                    if (!release) throw new Error('Release not found');
                    db.prepare('UPDATE odigo_releases SET status = ? WHERE id = ?').run('deprecated', id);
                    return { ...release, status: 'deprecated' };
                });
            },
            delete(id) {
                return transaction(() => {
                    const result = db.prepare('DELETE FROM odigo_releases WHERE id = ? AND status = ?').run(id, 'draft');
                    return result.changes > 0;
                });
            },
        },
        releasePackages: {
            add(data) {
                return transaction(() => {
                    const { release_id, filename, url, size, sha512, signature, signature_algorithm, architecture } = data;
                    const now = Date.now();
                    const result = db.prepare(`INSERT INTO odigo_release_packages
                        (release_id, filename, url, size, sha512, signature, signature_algorithm, architecture, created_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
                        .run(release_id, filename, url, size, sha512, signature ?? null, signature_algorithm ?? 'RSA-SHA256', architecture, now);
                    return { id: result.lastInsertRowid, ...data, created_at: now };
                });
            },
            getByRelease(release_id) {
                return db.prepare('SELECT * FROM odigo_release_packages WHERE release_id = ? ORDER BY created_at').all(release_id);
            },
            get(id) {
                return db.prepare('SELECT * FROM odigo_release_packages WHERE id = ?').get(id);
            },
            delete(id) {
                return db.prepare('DELETE FROM odigo_release_packages WHERE id = ?').run(id).changes > 0;
            },
            verifyPackage(package_id, fileBuffer) {
                const pkg = this.get(package_id);
                if (!pkg) return { valid: false, error: 'Package not found' };
                const hash = createHash('sha512').update(fileBuffer).digest('hex');
                if (hash !== pkg.sha512) return { valid: false, error: 'SHA-512 mismatch' };
                if (pkg.signature) {
                    const key = db.prepare('SELECT public_key, algorithm FROM odigo_update_keys WHERE active = 1 ORDER BY created_at DESC LIMIT 1').get();
                    if (!key) return { valid: false, error: 'No active verification key' };
                    const isValid = verify(key.algorithm, fileBuffer, Buffer.from(pkg.signature, 'base64'), key.public_key);
                    if (!isValid) return { valid: false, error: 'Signature verification failed' };
                }
                return { valid: true };
            },
        },
        releaseRollout: {
            assign(release_id, account_id) {
                return transaction(() => {
                    const release = db.prepare('SELECT rollout_percentage FROM odigo_releases WHERE id = ?').get(release_id);
                    if (!release) throw new Error('Release not found');
                    const rollout = release.rollout_percentage;
                    const hash = createHash('sha256').update(`${release_id}:${account_id}`).digest('hex');
                    const bucket = parseInt(hash.slice(0, 8), 16) % 100;
                    if (bucket >= rollout) return { assigned: false, reason: 'outside_rollout' };
                    const now = Date.now();
                    db.prepare(`INSERT OR IGNORE INTO odigo_release_rollout (release_id, account_id, assigned_at, status)
                        VALUES (?, ?, ?, 'pending')`).run(release_id, account_id, now);
                    return { assigned: true, bucket };
                });
            },
            getStatus(release_id, account_id) {
                return db.prepare('SELECT * FROM odigo_release_rollout WHERE release_id = ? AND account_id = ?').get(release_id, account_id);
            },
            markInstalled(release_id, account_id) {
                const now = Date.now();
                db.prepare(`UPDATE odigo_release_rollout SET status = ?, installed_at = ? WHERE release_id = ? AND account_id = ?`)
                    .run('installed', now, release_id, account_id);
            },
            markFailed(release_id, account_id) {
                db.prepare(`UPDATE odigo_release_rollout SET status = ? WHERE release_id = ? AND account_id = ?`)
                    .run('failed', release_id, account_id);
            },
            markSkipped(release_id, account_id) {
                db.prepare(`UPDATE odigo_release_rollout SET status = ? WHERE release_id = ? AND account_id = ?`)
                    .run('skipped', release_id, account_id);
            },
            stats(release_id) {
                const total = db.prepare('SELECT count(*) as count FROM odigo_release_rollout WHERE release_id = ?').get(release_id)?.count ?? 0;
                const installed = db.prepare('SELECT count(*) as count FROM odigo_release_rollout WHERE release_id = ? AND status = ?').get(release_id, 'installed')?.count ?? 0;
                const failed = db.prepare('SELECT count(*) as count FROM odigo_release_rollout WHERE release_id = ? AND status = ?').get(release_id, 'failed')?.count ?? 0;
                const pending = db.prepare('SELECT count(*) as count FROM odigo_release_rollout WHERE release_id = ? AND status = ?').get(release_id, 'pending')?.count ?? 0;
                const skipped = db.prepare('SELECT count(*) as count FROM odigo_release_rollout WHERE release_id = ? AND status = ?').get(release_id, 'skipped')?.count ?? 0;
                return { total, installed, failed, pending, skipped };
            },
        },
        updateKeys: {
            add(key_id, public_key, algorithm = 'RSA-SHA256') {
                const now = Date.now();
                db.prepare(`INSERT INTO odigo_update_keys (key_id, public_key, algorithm, active, created_at)
                    VALUES (?, ?, ?, 1, ?)`).run(key_id, public_key, algorithm, now);
                return { key_id, public_key, algorithm, active: 1, created_at: now };
            },
            list() {
                return db.prepare('SELECT * FROM odigo_update_keys ORDER BY created_at DESC').all();
            },
            revoke(key_id) {
                const now = Date.now();
                db.prepare('UPDATE odigo_update_keys SET active = 0, revoked_at = ? WHERE key_id = ?').run(now, key_id);
            },
            getActive() {
                return db.prepare('SELECT * FROM odigo_update_keys WHERE active = 1 ORDER BY created_at DESC LIMIT 1').get();
            },
        },
        getLatestRelease(channel, platform, architecture, currentVersion) {
            const release = db.prepare(`
                SELECT r.*,
                    (SELECT json_group_array(json_object(
                        'id', p.id, 'filename', p.filename, 'url', p.url, 'size', p.size, 'sha512', p.sha512,
                        'signature', p.signature, 'signature_algorithm', p.signature_algorithm, 'architecture', p.architecture
                    )) FROM odigo_release_packages p WHERE p.release_id = r.id) as packages
                FROM odigo_releases r
                WHERE r.channel = ? AND r.platform = ? AND r.architecture IN (?, 'all') AND r.status = 'published'
                ORDER BY
                    CAST(SUBSTR(r.version, 1, INSTR(r.version || '.', '.') - 1) AS INTEGER) DESC,
                    CAST(SUBSTR(SUBSTR(r.version, INSTR(r.version || '.', '.') + 1), 1, INSTR(SUBSTR(r.version, INSTR(r.version || '.', '.') + 1) || '.', '.') - 1) AS INTEGER) DESC,
                    CAST(SUBSTR(SUBSTR(r.version, INSTR(r.version, '.') + 1), INSTR(SUBSTR(r.version, INSTR(r.version, '.') + 1), '.') + 1) AS INTEGER) DESC
                LIMIT 1
            `).get(channel, platform, architecture);
            if (release && release.packages) {
                release.packages = JSON.parse(release.packages).filter(p => p !== null);
            }
            return release;
        },
        checkUpdate(channel, platform, architecture, currentVersion, accountId) {
            const release = this.getLatestRelease(channel, platform, architecture, currentVersion);
            if (!release) return { updateAvailable: false };
            const compare = (a, b) => {
                const [aMaj, aMin, aPat] = a.split('.').map(Number);
                const [bMaj, bMin, bPat] = b.split('.').map(Number);
                if (aMaj !== bMaj) return aMaj - bMaj;
                if (aMin !== bMin) return aMin - bMin;
                return aPat - bPat;
            };
            if (compare(release.version, currentVersion) <= 0) return { updateAvailable: false };
            if (release.rollout_percentage < 100) {
                if (!accountId) return { updateAvailable: false, reason: 'outside_rollout' };
                const rollout = this.releaseRollout.assign(release.id, accountId);
                if (!rollout.assigned) return { updateAvailable: false, reason: 'outside_rollout' };
            }
            return {
                updateAvailable: true,
                version: release.version,
                releaseNotes: release.release_notes,
                releaseDate: release.published_at,
                mandatory: Boolean(release.mandatory),
                minimumClientVersion: release.minimum_client_version,
                packages: release.packages,
            };
        },
    };
}
