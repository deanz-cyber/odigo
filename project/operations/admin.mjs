import { readFileSync } from 'node:fs';
import { filters, finderVisibility, topics } from '../radar-filters.mjs';
import { maxAvatarId } from '../radar-avatars.mjs';
import { mobileMoods, mobileIntentions } from '../radar-mobile-options.mjs';
import { hashPassword, normalizeEmail } from '../radar-auth.mjs';
import { notifyAndroidRelease } from './firebase-push.mjs';
import { openAiProviders } from './ai-providers.mjs';
import { openBots } from './bots.mjs';
import { checkLivekit } from './livekit-calls.mjs';
import { openReleases } from './releases.mjs';

const definitions = {
    ...JSON.parse(readFileSync(new URL('./settings.json', import.meta.url), 'utf8')),
    calls: { label: 'Communication: enable calls', value: true },
    voiceCalls: { label: 'Communication: enable voice', value: true },
    videoCalls: { label: 'Communication: enable video', value: true },
    callRingSeconds: { label: 'Communication: ring timeout (seconds)', value: 45, min: 10, max: 120 },
    googleSiteVerification: { label: 'SEO: Google Search Console verification code (content only)', value: '', optional: true, maxLength: 128 },
    seoTitle: { label: 'SEO: homepage title', value: 'Odigo Messenger | Discover People and Chat Online', maxLength: 100 },
    seoDescription: { label: 'SEO: homepage description', value: 'Explore the Odigo Messenger radar, find people by interest or language, organize your contacts and send private messages in Odigo Web.', maxLength: 300 },
    seoIndex: { label: 'SEO: allow public page indexing', value: true },
    seoSocialTitle: { label: 'SEO: social sharing title', value: 'Odigo Messenger | Discover People and Chat Online', maxLength: 100 },
    seoSocialDescription: { label: 'SEO: social sharing description', value: 'Discover people and chat with Odigo Messenger.', maxLength: 300 },
    seoSchema: { label: 'SEO: enable structured data', value: true },
};
export const defaults = Object.fromEntries(Object.entries(definitions).map(([key, setting]) => [key, setting.value]));
const roles = ['member', 'operator', 'admin'];
const pageSize = 50;

export const operationsSchema = `
    CREATE TABLE IF NOT EXISTS odigo_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        values_json TEXT NOT NULL CHECK (json_valid(values_json)),
        revision INTEGER NOT NULL
    ) STRICT;
    INSERT OR IGNORE INTO odigo_settings VALUES (1, '{}', 0);
    CREATE TABLE IF NOT EXISTS odigo_admin_roles (
        account_id TEXT PRIMARY KEY REFERENCES accounts ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('operator','admin'))
    ) STRICT;
    CREATE TABLE IF NOT EXISTS odigo_admin_events (
        id INTEGER PRIMARY KEY,
        at INTEGER NOT NULL,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        target TEXT,
        details TEXT NOT NULL CHECK (json_valid(details))
    ) STRICT;
`;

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

export const endpointPolicies = {
    'POST /api/login': ['authWindowSeconds', 'loginSourceLimit', 'loginAccountLimit'],
    'POST /api/register': ['registration', 'passwordMinLength', 'registrationSourceLimit', 'registrationAccountLimit'],
    'POST /api/logout': [],
    'POST /api/session': ['sessionIdleMinutes'],
    'POST /api/updates': ['pollSeconds', 'pollCheckMs', 'presenceWriteSeconds'],
    'POST /api/sync': ['messagePageSize'],
    'POST /api/history': ['messagePageSize'],
    'POST /api/read': [],
    'POST /api/archive': [],
    'POST /api/mobile/contacts': [],
    'POST /api/mobile/groups': [],
    'POST /api/presence': [],
    'POST /api/mobile/presence': [],
    'POST /api/radar': [],
    'POST /api/messages': ['messageMaxLength'],
    'GET /api/backend-status': [],
    'GET /api/site': ['siteName', 'headline', 'intro', 'registration'],
    'GET /api/admin/session': [],
    'GET /api/admin/overview': [],
    'GET /api/admin/users': [],
    'PATCH /api/admin/users': [],
    'POST /api/admin/impersonate': [],
    'GET /api/admin/ai-activity': [],
    'POST /api/admin/ai-activity': [],
    'GET /api/admin/ai-conversations': [],
    'POST /api/admin/ai-conversations': [],
    'GET /api/admin/bots': [],
    'POST /api/admin/bots': [],
    'GET /api/admin/ai-providers': [],
    'POST /api/admin/ai-providers': [],
    'GET /api/admin/settings': [],
    'PUT /api/admin/settings': [],
    'GET /api/admin/audit': [],
    'GET /api/admin/releases': [],
    'GET /api/admin/releases/:id': [],
    'POST /api/admin/releases': [],
    'PATCH /api/admin/releases/:id': [],
    'POST /api/admin/releases/:id/publish': [],
    'POST /api/admin/releases/:id/withdraw': [],
    'POST /api/admin/releases/:id/deprecate': [],
    'DELETE /api/admin/releases/:id': [],
    'POST /api/admin/releases/:id/packages': [],
    'DELETE /api/admin/releases/packages/:id': [],
    'GET /api/admin/releases/:id/rollout': [],
    'GET /api/admin/update-keys': [],
    'POST /api/admin/update-keys': [],
    'POST /api/admin/update-keys/:id/revoke': [],
};
const memberSelect = `
    SELECT a.id, a.email, p.name, a.created_at AS createdAt,
    a.disabled, a.account_type, coalesce(r.role, 'member') AS role
    FROM accounts a JOIN profiles p ON p.id = a.id
    LEFT JOIN odigo_admin_roles r ON r.account_id = a.id
`;

const profileOptions = Object.fromEntries(Object.entries(filters).map(([key, [label, , values]]) => [
    key, { label, values: ['site', 'mood', 'status'].includes(key) ? values : ['', ...values] },
]));
profileOptions.mood.values = [...new Set([...profileOptions.mood.values, ...mobileMoods.map(([value]) => value)])];
profileOptions.intention.values = [...new Set([...profileOptions.intention.values, ...mobileIntentions.map(([value]) => value)])];
profileOptions.topic = { label: 'Topic', values: topics };
profileOptions.visibility = { label: 'Radar visibility', values: Object.values(finderVisibility) };

function usable(key, value) {
    if (!Object.hasOwn(definitions, key)) return false;
    if (key === 'googleSiteVerification') return typeof value === 'string' && /^[A-Za-z0-9_-]{0,128}$/.test(value);
    const definition = definitions[key];
    switch (typeof definition.value) {
        case 'boolean': return typeof value === 'boolean';
        case 'number': return Number.isInteger(value) && value >= definition.min && value <= definition.max;
        case 'string': return typeof value === 'string' && value.trim().length > 0 && value.length <= definition.maxLength;
        default: return false;
    }
}

function validProfile(profile) {
    return profile && typeof profile === 'object' && !Array.isArray(profile) &&
    Object.entries(profile).every(([field, value]) => {
        if (field === 'name') return typeof value === 'string' && Boolean(value.trim()) && value.trim().length <= 32 && !value.includes('\0');
        if (field === 'email') return value === null || (typeof value === 'string' && value.length <= 254 &&
            /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(value)));
        if (field === 'avatar_id') return value === null || (Number.isInteger(value) && value >= 1 && value <= maxAvatarId);
        return Object.hasOwn(profileOptions, field) && profileOptions[field].values.includes(value);
    });
}

export function openOperations(db, transaction, bumpPresence, createAccount) {
    const selectSettings = db.prepare('SELECT values_json, revision FROM odigo_settings WHERE id = 1');
    const findRole = db.prepare(`SELECT coalesce(r.role, 'member') AS role FROM accounts a
        LEFT JOIN odigo_admin_roles r ON r.account_id = a.id WHERE a.id = ? AND a.disabled = 0`);
    const role = id => findRole.get(id)?.role;
    const findMember = db.prepare(memberSelect + ' WHERE a.id = ?');
    const record = db.prepare('INSERT INTO odigo_admin_events (at,actor,action,target,details) VALUES (?,?,?,?,?)');
    const changeRole = db.prepare(`INSERT INTO odigo_admin_roles VALUES (?,?)
        ON CONFLICT(account_id) DO UPDATE SET role = excluded.role`);
    const deleteSessions = db.prepare('DELETE FROM sessions WHERE owner_id = ?');
    const deleteRememberedLogins = db.prepare('DELETE FROM remembered_logins WHERE owner_id = ?');
    const revokeSessions = id => {
        deleteSessions.run(id);
        deleteRememberedLogins.run(id);
    };
    let cached;
    function settings() {
        const current = selectSettings.get();
        if (cached?.revision !== current.revision) {
            const valid = Object.entries(JSON.parse(current.values_json)).filter(([key, value]) => usable(key, value));
            cached = { revision: current.revision, values: { ...defaults, ...Object.fromEntries(valid) } };
        }
        return cached;
    }

    const releases = openReleases(db, transaction, { settings, role, record });

    const ai = openAiProviders(db, transaction, role, record);
    const bots = openBots(db, transaction, { role, record, createAccount, revokeSessions, validProfile, profileOptions, maxAvatarId, ai,
        notifyPresence: id => bumpPresence.run(id, Date.now() - settings().values.sessionIdleMinutes * 60_000),
    });
    return {
        settings,
        auditAction: (actor, action, target, details = {}) => record.run(Date.now(), actor, action, target, JSON.stringify(details)),
        role,
        seedAdministrators: () => db.prepare(`SELECT a.id FROM accounts a JOIN odigo_admin_roles r ON r.account_id=a.id
            WHERE a.disabled=0 AND a.account_type='human' AND r.role='admin' LIMIT 2`).all().map(row => row.id),
        ...bots,
        ai,
        ...releases,
        bootstrap(email) {
            return transaction(() => {
                if (db.prepare("SELECT 1 FROM odigo_admin_roles WHERE role='admin'").get()) return null;
                const account = db.prepare("SELECT id FROM accounts WHERE email = ? AND disabled = 0 AND account_type = 'human'").get(email);
                if (!account) return null;
                changeRole.run(account.id, 'admin');
                revokeSessions(account.id);
                record.run(Date.now(), 'console', 'admin.bootstrap', account.id, '{}');
                return account.id;
            });
        },
        updateSettings(actor, revision, changes) {
            if (!Number.isSafeInteger(revision) || !changes || typeof changes !== 'object' || Array.isArray(changes)) {
                return { status: 400 };
            }
            const entries = Object.entries(changes);
            if (!entries.length || !entries.every(([key, value]) => usable(key, value))) return { status: 400 };
            return transaction(() => {
                if (role(actor) !== 'admin') return { status: 403 };
                const current = settings();
                if (current.revision !== revision) return { status: 409 };
                const changed = Object.fromEntries(entries.filter(([key, value]) => current.values[key] !== value));
                if (!Object.keys(changed).length) return { status: 200, data: current };
                db.prepare('UPDATE odigo_settings SET values_json = ?, revision = revision + 1 WHERE id = 1')
                    .run(JSON.stringify({ ...current.values, ...changed }));
                const before = Object.fromEntries(Object.keys(changed).map(key => [key, current.values[key]]));
                record.run(Date.now(), actor, 'settings.update', null, JSON.stringify({ before, after: changed }));
                return { status: 200, data: settings() };
            });
        },
        overview() {
            return db.prepare(`SELECT
                (SELECT count(*) FROM accounts) AS accounts,
                (SELECT count(*) FROM accounts WHERE disabled=1) AS disabled,
                (SELECT count(DISTINCT owner_id) FROM sessions WHERE last_used >= ?) AS activeAccounts,
                (SELECT count(*) FROM messages) AS messages,
                (SELECT count(*) FROM mobile_contacts) AS contacts`)
                .get(Date.now() - settings().values.sessionIdleMinutes * 60_000);
        },
        users(search, after) {
            const rows = db.prepare(`${memberSelect}
                WHERE a.id > ? AND (instr(lower(coalesce(a.email, '')), lower(?)) > 0 OR instr(lower(p.name), lower(?)) > 0)
                ORDER BY a.id LIMIT ?`).all(after, search, search, pageSize + 1);
            return { users: rows.slice(0, pageSize), next: rows.length > pageSize ? rows[pageSize - 1].id : null };
        },
        userDetails(id) {
            const user = findMember.get(id);
            if (!user) return { status: 404 };
            const profile = db.prepare(`SELECT ${Object.keys(profileOptions).join(', ')}, avatar_id
                FROM profiles WHERE id = ?`).get(id);
            return { status: 200, data: { ...user, profile, profileOptions, maxAvatarId } };
        },
        impersonate(actor, id, createSession) {
            if (typeof id !== 'string' || !id || id.length > 36) return { status: 400 };
            return transaction(() => {
                if (role(actor) !== 'admin') return { status: 403 };
                const user = findMember.get(id);
                if (!user) return { status: 404 };
                if (user.disabled) return { status: 409, data: { error: 'This account is suspended.' } };
                const token = createSession(id);
                record.run(Date.now(), actor, 'user.impersonate', id, '{}');
                return { status: 200, data: { token } };
            });
        },
        async updateUser(actor, { id, disabled, role: nextRole, revoke, account_type, profile, password }) {
            const edit = profile !== undefined || account_type !== undefined || password !== undefined;
            if (account_type !== undefined && !['human', 'bot'].includes(account_type)) return { status: 400 };
            if (profile !== undefined && !validProfile(profile)) return { status: 400 };
            if (typeof id !== 'string' || (id === actor && (disabled !== undefined || nextRole !== undefined || revoke))
                || (disabled !== undefined && typeof disabled !== 'boolean')
                || (nextRole !== undefined && !roles.includes(nextRole))
                || (revoke !== undefined && revoke !== true)
                || (disabled === undefined && nextRole === undefined && !revoke && !edit)) return { status: 400 };
            let passwordHash;
            if (password !== undefined) {
                if (role(actor) !== 'admin') return { status: 403 };
                const minimum = settings().values.passwordMinLength;
                if (typeof password !== 'string' || !password.trim() || password.length < minimum || password.length > 128) {
                    return { status: 400, data: { error: `Password must be between ${minimum} and 128 characters.` } };
                }
                passwordHash = await hashPassword(password);
            }
            return transaction(() => {
                const actorRole = role(actor);
                const target = findMember.get(id);
                if (!target) return { status: 404 };
                if (actorRole !== 'admin' && (actorRole !== 'operator' || target.role !== 'member' || nextRole !== undefined || edit)) {
                    return { status: 403 };
                }
                if (((account_type ?? target.account_type) === 'bot' && (nextRole ?? target.role) !== 'member') ||
                    (account_type === 'bot' && target.role !== 'member')) {
                    return { status: 409, data: { error: 'Bot accounts cannot have administration roles.' } };
                }
                if (target.role === 'admin') {
                    const other = db.prepare(`SELECT 1 FROM odigo_admin_roles r JOIN accounts a ON a.id=r.account_id
                        WHERE r.role='admin' AND a.disabled=0 AND a.id<>?`).get(id);
                    if (!other && (disabled === true || (nextRole !== undefined && nextRole !== 'admin'))) return { status: 409 };
                }
                if (edit) {
                    const { email, ...fields } = profile ?? {};
                    if (passwordHash && !(email === undefined ? target.email : email)) {
                        return { status: 400, data: { error: 'Set the account email before assigning a password.' } };
                    }
                    if (email !== undefined) {
                        const address = email === null ? null : normalizeEmail(email);
                        if (db.prepare('SELECT 1 FROM accounts WHERE email = ? AND id <> ?').get(address, id)) {
                            return { status: 409, data: { error: 'Email is already in use.' } };
                        }
                        db.prepare('UPDATE accounts SET email = ? WHERE id = ?').run(address, id);
                    }
                    if (Object.hasOwn(fields, 'name')) fields.name = fields.name.trim();
                    const keys = Object.keys(fields);
                    if (keys.length) db.prepare(`UPDATE profiles SET ${keys.map(key => key + ' = ?').join(', ')} WHERE id = ?`)
                        .run(...Object.values(fields), id);
                    if (account_type !== undefined && account_type !== target.account_type) {
                        db.prepare('UPDATE accounts SET account_type = ? WHERE id = ?').run(account_type, id);
                    }
                    if (passwordHash) db.prepare('UPDATE accounts SET password_hash = ? WHERE id = ?').run(passwordHash, id);
                }
                if (disabled !== undefined) db.prepare('UPDATE accounts SET disabled=? WHERE id=?').run(Number(disabled), id);
                if (nextRole === 'member') db.prepare('DELETE FROM odigo_admin_roles WHERE account_id=?').run(id);
                else if (nextRole) changeRole.run(id, nextRole);
                if (passwordHash || revoke || disabled === true || (nextRole && nextRole !== target.role)) {
                    revokeSessions(id);
                }
                if (edit || revoke || disabled === true || (nextRole && nextRole !== target.role)) {
                    bumpPresence.run(id, Date.now() - settings().values.sessionIdleMinutes * 60_000);
                }
                const after = findMember.get(id);
                record.run(Date.now(), actor, 'user.update', id, JSON.stringify({
                    before: { disabled: Boolean(target.disabled), role: target.role },
                    after: { disabled: Boolean(after.disabled), role: after.role },
                    revoke: Boolean(revoke),
                    profileFields: Object.keys(profile ?? {}),
                    account_type,
                    passwordChanged: passwordHash ? true : undefined,
                }));
                return { status: 200, data: after };
            });
        },
        audit(before) {
            const rows = db.prepare('SELECT * FROM odigo_admin_events WHERE id < ? ORDER BY id DESC LIMIT ?')
                .all(before, pageSize + 1);
            return {
                events: rows.slice(0, pageSize).map(row => ({ ...row, details: JSON.parse(row.details) })),
                next: rows.length > pageSize ? rows[pageSize - 1].id : null,
            };
        },
    };
}

export async function serveAdmin({ request, response, url, operations, actor, send, jsonBody, createImpersonationSession, changeTakeover }) {
    const role = operations.role(actor);
    if (!role || role === 'member') return send(response, 403, { error: 'Administrator access required.' });
    const key = request.method + ' ' + url.pathname;
    const adminOnly = new Set(['GET /api/admin/settings', 'PUT /api/admin/settings', 'GET /api/admin/audit',
        'POST /api/admin/impersonate', 'GET /api/admin/bots', 'POST /api/admin/bots', 'GET /api/admin/ai-providers',
        'POST /api/admin/ai-providers', 'GET /api/admin/ai-activity', 'POST /api/admin/ai-activity',
        'GET /api/admin/ai-conversations', 'POST /api/admin/ai-conversations', 'GET /api/admin/releases/id', 'GET /api/admin/releases', 'POST /api/admin/releases',
        'PATCH /api/admin/releases', 'POST /api/admin/releases/publish', 'POST /api/admin/releases/withdraw',
        'POST /api/admin/releases/deprecate', 'DELETE /api/admin/releases',
        'POST /api/admin/releases/packages', 'DELETE /api/admin/releases/packages',
        'GET /api/admin/releases/rollout', 'GET /api/admin/update-keys',
        'POST /api/admin/calls/check', 'POST /api/admin/update-keys', 'POST /api/admin/update-keys/revoke']);
    if (adminOnly.has(key) && role !== 'admin') return send(response, 403, { error: 'Administrator access required.' });
    let result;
    switch (key) {
        case 'GET /api/admin/session': return send(response, 200, { id: actor, role });
        case 'POST /api/admin/calls/check': return send(response, 200, { status: await checkLivekit() });
        case 'GET /api/admin/overview':
            return send(response, 200, { ...operations.overview(), endpoints: endpointPolicies,
                ...(role === 'admin' ? { messagePush: operations.messagePush.diagnostics(), calls: operations.callDiagnostics() } : {}) });
        case 'GET /api/admin/users':
            if (url.searchParams.has('id')) {
                result = operations.userDetails(url.searchParams.get('id'));
                break;
            }
            return send(response, 200, operations.users(url.searchParams.get('q')?.slice(0, 254) ?? '',
                url.searchParams.get('after')?.slice(0, 36) ?? ''));
        case 'GET /api/admin/ai-activity':
            return send(response, 200, operations.aiMessaging.overview());
        case 'POST /api/admin/ai-activity':
            result = operations.aiMessaging.action(actor, await jsonBody(request, 4096));
            break;
        case 'GET /api/admin/ai-conversations':
            return send(response, 200, operations.aiMessaging.conversations(url.searchParams.get('bot')?.slice(0, 36) ?? null, actor));
        case 'POST /api/admin/ai-conversations':
            result = changeTakeover(await jsonBody(request, 4096));
            break;
        case 'GET /api/admin/ai-providers':
            return send(response, 200, operations.ai.overview());
        case 'POST /api/admin/ai-providers':
            result = await operations.ai.action(actor, await jsonBody(request, 128 * 1024));
            break;
        case 'GET /api/admin/bots': {
            const query = url.searchParams;
            const flag = name => ['0', '1'].includes(query.get(name)) ? Number(query.get(name)) : null;
            result = operations.bots({ id: query.get('id')?.slice(0, 36), search: query.get('q')?.slice(0, 254) ?? '',
                after: query.get('after')?.slice(0, 36) ?? '', archived: flag('archived'), ai: flag('ai') });
            break;
        }
        case 'POST /api/admin/bots': {
            const body = await jsonBody(request, 160 * 1024);
            result = body?.action === 'test_ai' ? await operations.botTest(actor, body) : operations.botAction(actor, body);
            break;
        }
        case 'POST /api/admin/impersonate': {
            const body = await jsonBody(request);
            result = operations.impersonate(actor, body?.id, createImpersonationSession);
            break;
        }
        case 'PATCH /api/admin/users':
            result = await operations.updateUser(actor, await jsonBody(request));
            break;
        case 'GET /api/admin/settings':
            return send(response, 200, { ...operations.settings(), definitions });
        case 'PUT /api/admin/settings': {
            const { revision, changes } = await jsonBody(request);
            result = operations.updateSettings(actor, revision, changes);
            break;
        }
        case 'GET /api/admin/audit': {
            const before = Number(url.searchParams.get('before') ?? Number.MAX_SAFE_INTEGER);
            if (!Number.isSafeInteger(before) || before < 1) return send(response, 400, { error: 'Invalid cursor.' });
            return send(response, 200, operations.audit(before));
        }
        case 'GET /api/admin/releases': {
            const { channel, platform, architecture, status, limit = pageSize, before } = Object.fromEntries(url.searchParams);
            result = operations.releases.list(actor, { channel, platform, architecture, status, limit: Number(limit), before: before ? Number(before) : undefined });
            break;
        }
        case 'GET /api/admin/releases/id': {
            const id = url.searchParams.get('id');
            if (!id) return send(response, 400, { error: 'Missing release ID' });
            result = operations.releases.get(actor, Number(id));
            break;
        }
        case 'POST /api/admin/releases': {
            const body = await jsonBody(request);
            result = operations.releases.create(actor, body);
            break;
        }
        case 'PATCH /api/admin/releases': {
            const body = await jsonBody(request);
            const id = url.searchParams.get('id');
            if (!id) return send(response, 400, { error: 'Missing release ID' });
            result = operations.releases.update(actor, Number(id), body);
            break;
        }
        case 'POST /api/admin/releases/publish': {
            const id = url.searchParams.get('id');
            if (!id) return send(response, 400, { error: 'Missing release ID' });
            result = operations.releases.publish(actor, Number(id));
            if (result.status === 200) {
                try { result.data.push = await notifyAndroidRelease(result.data); }
                catch (error) { console.warn('Odigo push failed:', error.message); result.data.push = { status: 'failed' }; }
            }
            break;
        }
        case 'POST /api/admin/releases/withdraw': {
            const id = url.searchParams.get('id');
            if (!id) return send(response, 400, { error: 'Missing release ID' });
            result = operations.releases.withdraw(actor, Number(id));
            break;
        }
        case 'POST /api/admin/releases/deprecate': {
            const id = url.searchParams.get('id');
            if (!id) return send(response, 400, { error: 'Missing release ID' });
            result = operations.releases.deprecate(actor, Number(id));
            break;
        }
        case 'DELETE /api/admin/releases': {
            const id = url.searchParams.get('id');
            if (!id) return send(response, 400, { error: 'Missing release ID' });
            result = operations.releases.delete(actor, Number(id));
            break;
        }
        case 'POST /api/admin/releases/packages': {
            const body = await jsonBody(request);
            const release_id = url.searchParams.get('release_id');
            if (!release_id) return send(response, 400, { error: 'Missing release_id' });
            result = operations.releasePackages.add(actor, Number(release_id), body);
            break;
        }
        case 'DELETE /api/admin/releases/packages': {
            const id = url.searchParams.get('id');
            if (!id) return send(response, 400, { error: 'Missing package ID' });
            result = operations.releasePackages.delete(actor, Number(id));
            break;
        }
        case 'GET /api/admin/releases/rollout': {
            const release_id = url.searchParams.get('release_id');
            if (!release_id) return send(response, 400, { error: 'Missing release_id' });
            result = operations.releaseRollout.stats(actor, Number(release_id));
            break;
        }
        case 'GET /api/admin/update-keys': {
            result = operations.updateKeys.list(actor);
            break;
        }
        case 'POST /api/admin/update-keys': {
            const body = await jsonBody(request);
            result = operations.updateKeys.add(actor, body);
            break;
        }
        case 'POST /api/admin/update-keys/revoke': {
            const key_id = url.searchParams.get('key_id');
            if (!key_id) return send(response, 400, { error: 'Missing key_id' });
            result = operations.updateKeys.revoke(actor, key_id);
            break;
        }
        default: return send(response, 404, { error: 'Unknown admin route.' });
    }
    const errors = { 400: 'Invalid request or setting value.', 403: 'Insufficient permissions.',
        404: 'Not found.', 409: 'Conflict. Refresh the panel and check the current state.' };
    return send(response, result.status, result.data ?? { error: errors[result.status] });
}
