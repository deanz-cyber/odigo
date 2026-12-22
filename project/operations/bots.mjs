import { randomUUID } from 'node:crypto';

import { modelPattern } from './ai-adapter.mjs';

export const accountTypeColumn = "account_type TEXT NOT NULL DEFAULT 'human' CHECK (account_type IN ('human','bot'))";
export const botSchema = `
    CREATE TABLE odigo_bot_profiles (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        personality_prompt TEXT NOT NULL DEFAULT '',
        identity_settings TEXT NOT NULL DEFAULT '{}' CHECK (json_type(identity_settings) = 'object'),
        personality_settings TEXT NOT NULL DEFAULT '{}' CHECK (json_type(personality_settings) = 'object'),
        custom_attributes TEXT NOT NULL DEFAULT '[]' CHECK (json_type(custom_attributes) = 'array'),
        communication_settings TEXT NOT NULL DEFAULT '{}' CHECK (json_type(communication_settings) = 'object'),
        schedule_settings TEXT NOT NULL DEFAULT '{}' CHECK (json_type(schedule_settings) = 'object'),
        ai_overrides TEXT NOT NULL DEFAULT '{}' CHECK (json_type(ai_overrides) = 'object'),
        ai_enabled INTEGER NOT NULL DEFAULT 0 CHECK (ai_enabled IN (0,1)),
        revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    ) STRICT;
    CREATE TRIGGER odigo_bot_no_roles_insert BEFORE INSERT ON odigo_admin_roles
        WHEN EXISTS (SELECT 1 FROM accounts WHERE id = NEW.account_id AND account_type = 'bot')
        BEGIN SELECT RAISE(ABORT, 'Bots cannot have administration roles'); END;
    CREATE TRIGGER odigo_bot_no_roles_update BEFORE UPDATE ON odigo_admin_roles
        WHEN EXISTS (SELECT 1 FROM accounts WHERE id = NEW.account_id AND account_type = 'bot')
        BEGIN SELECT RAISE(ABORT, 'Bots cannot have administration roles'); END;
    CREATE TRIGGER odigo_bot_no_role_conversion BEFORE UPDATE OF account_type ON accounts
        WHEN NEW.account_type = 'bot' AND EXISTS (SELECT 1 FROM odigo_admin_roles WHERE account_id = OLD.id)
        BEGIN SELECT RAISE(ABORT, 'Remove the administration role before converting an account'); END;
    CREATE TRIGGER odigo_bot_profile_insert AFTER UPDATE OF account_type ON accounts
        WHEN NEW.account_type = 'bot' AND OLD.account_type <> 'bot'
        BEGIN
            INSERT INTO odigo_bot_profiles (account_id, created_at, updated_at)
                VALUES (NEW.id, unixepoch() * 1000, unixepoch() * 1000)
            ON CONFLICT(account_id) DO NOTHING;
        END;
    CREATE TRIGGER odigo_bot_profile_deactivate AFTER UPDATE OF account_type ON accounts
        WHEN NEW.account_type = 'human' AND OLD.account_type = 'bot'
        BEGIN
            UPDATE odigo_bot_profiles SET ai_enabled = 0, revision = revision + 1, updated_at = unixepoch() * 1000
                WHERE account_id = NEW.id;
        END;
    CREATE TRIGGER odigo_bot_revision_archive AFTER UPDATE OF disabled ON accounts
        WHEN OLD.disabled <> NEW.disabled AND NEW.account_type = 'bot'
        BEGIN
            UPDATE odigo_bot_profiles SET revision = revision + 1, updated_at = unixepoch() * 1000
                WHERE account_id = NEW.id;
        END;
    CREATE TRIGGER odigo_bot_revision_profile AFTER UPDATE OF
        name, avatar_id, topic, mood, site, status, age, gender, region, language, occupation, relationship, intention, zodiac, visibility
        ON profiles
        BEGIN
            UPDATE odigo_bot_profiles SET revision = revision + 1, updated_at = unixepoch() * 1000
                WHERE account_id = NEW.id;
        END;
`;

export function migrateBotAccounts(db, version) {
    if (version !== 0) db.exec(`ALTER TABLE accounts ADD COLUMN ${accountTypeColumn}`);
    db.exec(botSchema);
    if (version !== 0) {
        // Only the explicit v6 metadata is used, never names or profile attributes.
        db.exec(`UPDATE accounts SET account_type = 'bot' WHERE is_demo = 1
                AND id NOT IN (SELECT account_id FROM odigo_admin_roles);
            ALTER TABLE accounts DROP COLUMN is_demo;
            ALTER TABLE accounts DROP COLUMN ai_enabled;`);
    }
    if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Bot migration failed referential integrity checks.');
}

const integer = (label, min, max) => ({ label, type: 'integer', min, max });
const number = (label, min, max) => ({ label, type: 'number', min, max });
const toggle = label => ({ label, type: 'boolean' });
const string = (label, max) => ({ label, type: 'string', max });
const select = (label, options) => ({ label, type: 'select', options });
const fields = {
    identity_settings: {
        biography: { ...string('Biography', 2000), type: 'textarea' },
        birth_date: { label: 'Birth date', type: 'date' },
        country: string('Country', 100), city: string('City', 100), education: string('Education', 160),
        languages: string('Additional languages', 300), interests: string('Interests', 600),
    },
    personality_settings: Object.fromEntries(
        ['Sociability', 'Humor', 'Empathy', 'Curiosity', 'Directness', 'Creativity', 'Formality',
            'Emotionality', 'Patience', 'Initiative', 'Sarcasm'].map(label => [label.toLowerCase(), integer(label, 0, 100)]),
    ),
    communication_settings: {
        min_reply_delay: integer('Minimum reply delay (seconds)', 0, 3600),
        max_reply_delay: integer('Maximum reply delay (seconds)', 0, 3600),
        grouping_delay: integer('Message grouping delay (seconds)', 0, 3600),
        max_grouping_time: integer('Maximum grouping time (seconds)', 0, 3600),
        response_length: select('Preferred response length', ['short', 'medium', 'long']),
        emoji_frequency: integer('Emoji frequency (%)', 0, 100),
        typing_indicator: toggle('Typing indicator'),
        detect_language: toggle('Automatic language detection'),
        initiate_conversations: toggle('Conversation initiation'),
        multiple_replies: toggle('Multiple message replies'),
    },
    schedule_settings: {
        timezone: { ...string('IANA timezone', 100), type: 'timezone' },
        offline_behavior: select('Offline behavior', ['ignore', 'queue']),
        manual_override: select('Manual override', ['schedule', 'available', 'unavailable']),
        enabled: toggle('Schedule enabled'),
    },
    ai_overrides: {
        inherit_global: toggle('Inherit global configuration'),
        provider_id: { label: 'Provider override', type: 'provider' },
        model: { ...string('Model override', 150), type: 'model' },
        context_token_limit: integer('Context token limit', 1, 2000000),
        temperature: number('Temperature', 0, 2),
        max_output_tokens: integer('Maximum output tokens', 1, 131072),
        daily_reply_limit: integer('Daily reply limit', 0, 100000),
        daily_cost_limit: number('Daily cost limit', 0, 10000),
        memory_enabled: toggle('Memory enabled'),
    },
};
const jsonColumns = ['identity_settings', 'personality_settings', 'custom_attributes', 'communication_settings',
    'schedule_settings', 'ai_overrides'];
const profileKeys = ['name', 'avatar_id', 'topic', 'mood', 'site', 'status', 'age', 'gender', 'region', 'language',
    'occupation', 'relationship', 'intention', 'zodiac', 'visibility'];
const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
export const botPromptLimit = 12000;
const attributeLimit = 24;
const attributeTypes = ['text', 'number', 'boolean', 'date', 'list'];
const visibilities = ['public', 'private', 'ai_context'];
const format = 'odigo-bot-personality';
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validKeys = (value, keys) => object(value) && Object.keys(value).every(key => keys.includes(key));
const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value && value >= '1900-01-01';
const bounded = (value, max) => typeof value === 'string' && value.length <= max && !value.includes('\0');

function validField(rule, value) {
    switch (rule.type) {
        case 'integer': if (!Number.isSafeInteger(value)) return false;
        // Numeric ranges share the same bounds check.
        case 'number': return Number.isFinite(value) && value >= rule.min && value <= rule.max;
        case 'boolean': return typeof value === 'boolean';
        case 'select': return rule.options.includes(value);
        case 'date': return date(value);
        case 'model': return typeof value === 'string' && modelPattern.test(value);
        case 'provider': return typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value);
        case 'timezone':
            if (!bounded(value, rule.max) || !/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(value)) return false;
            try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; } catch { return false; }
        default: return bounded(value, rule.max);
    }
}

function validAttributes(attributes) {
    if (!Array.isArray(attributes) || attributes.length > attributeLimit) return false;
    const keys = new Set();
    return attributes.every(entry => {
        if (!validKeys(entry, ['key', 'label', 'value', 'type', 'visibility']) ||
            typeof entry.key !== 'string' || !/^[a-z][a-z0-9_.-]{0,39}$/i.test(entry.key) ||
            keys.has(entry.key.toLowerCase()) || !bounded(entry.label, 80) || !entry.label.trim() ||
            !visibilities.includes(entry.visibility)) return false;
        keys.add(entry.key.toLowerCase());
        const { value } = entry;
        switch (entry.type) {
            case 'text': return bounded(value, 500);
            case 'number': return Number.isFinite(value) && Math.abs(value) <= 1e12;
            case 'boolean': return typeof value === 'boolean';
            case 'date': return date(value);
            case 'list': return Array.isArray(value) && value.length <= 12 && value.every(item => bounded(item, 100));
            default: return false;
        }
    });
}

function validRanges(week) {
    const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
    return validKeys(week, days) && Object.values(week).every(ranges => {
        if (!Array.isArray(ranges) || ranges.length > 8 || !ranges.every(range =>
            validKeys(range, ['start', 'end']) && typeof range.start === 'string' && typeof range.end === 'string' &&
            clock.test(range.start) && (clock.test(range.end) || range.end === '24:00') && range.start < range.end)) return false;
        return [...ranges].sort((a, b) => a.start.localeCompare(b.start)).every((range, index, sorted) =>
            !index || sorted[index - 1].end <= range.start);
    });
}

function validConfiguration(config, ai) {
    if (!validKeys(config, ['personality_prompt', ...jsonColumns]) ||
        !bounded(config.personality_prompt, botPromptLimit) || !validAttributes(config.custom_attributes)) return false;
    for (const [section, rules] of Object.entries(fields)) {
        const keys = Object.keys(rules);
        if (section === 'schedule_settings') keys.push('weekly', 'breaks');
        if (!validKeys(config[section], keys)) return false;
        for (const [key, value] of Object.entries(config[section])) {
            if (Object.hasOwn(rules, key) ? !validField(rules[key], value) : !validRanges(value)) return false;
        }
    }
    const overrides = config.ai_overrides;
    if (overrides.provider_id && !ai.providerExists(overrides.provider_id)) return false;
    if (overrides.max_output_tokens > overrides.context_token_limit) return false;
    const communication = config.communication_settings;
    const schedule = config.schedule_settings;
    return (communication.min_reply_delay ?? 0) <= (communication.max_reply_delay ?? Infinity) &&
        (communication.grouping_delay ?? 0) <= (communication.max_grouping_time ?? Infinity) &&
        (!schedule.enabled || Boolean(schedule.timezone));
}

export function openBots(db, transaction, { role, record, createAccount, revokeSessions, notifyPresence, validProfile, profileOptions, maxAvatarId, ai }) {
    const bot = db.prepare(`SELECT a.id, a.disabled, b.* FROM accounts a
        JOIN odigo_bot_profiles b ON b.account_id = a.id WHERE a.id = ? AND a.account_type = 'bot'`);
    const selectProfile = db.prepare(`SELECT ${profileKeys.join(', ')} FROM profiles WHERE id = ?`);
    const saveProfile = db.prepare(`UPDATE profiles SET ${profileKeys.map(key => key + ' = ?').join(', ')} WHERE id = ?`);
    const save = db.prepare(`UPDATE odigo_bot_profiles SET personality_prompt = ?,
        ${jsonColumns.map(key => key + ' = ?').join(', ')}, ai_enabled = ?,
        revision = revision + 1, updated_at = ? WHERE account_id = ?`);
    const defaults = Object.fromEntries(jsonColumns.map(key => [key, key === 'custom_attributes' ? [] : {}]));
    const readConfig = row => ({ personality_prompt: row.personality_prompt,
        ...Object.fromEntries(jsonColumns.map(key => [key, JSON.parse(row[key])])) });
    function details(row) {
        return { id: row.id, archived: Boolean(row.disabled), ai_enabled: Boolean(row.ai_enabled), revision: row.revision,
            created_at: row.created_at, updated_at: row.updated_at, profile: selectProfile.get(row.id), config: readConfig(row) };
    }
    function write(id, profile, config, enabled) {
        saveProfile.run(...profileKeys.map(key => profile[key]), id);
        save.run(config.personality_prompt, ...jsonColumns.map(key => JSON.stringify(config[key])), Number(enabled), Date.now(), id);
        notifyPresence(id);
    }
    function create(profile, config) {
        const id = randomUUID();
        createAccount({ id, name: profile.name });
        db.prepare("UPDATE accounts SET account_type = 'bot' WHERE id = ?").run(id);
        write(id, { ...selectProfile.get(id), ...profile, name: profile.name.trim() }, config, false);
        return id;
    }
    const result = (status, data) => ({ status, data });
    const bad = message => result(400, { error: message });
    function action(actor, request) {
        if (!object(request)) return bad('Invalid bot request.');
        const { action, id, revision } = request;
        return transaction(() => {
            if (role(actor) !== 'admin') return result(403);
            if (action === 'create' || action === 'import') {
                const document = action === 'import' ? request.document : {
                    format, version: 1, profile: request.profile, config: { personality_prompt: '', ...defaults },
                };
                if (!validKeys(document, ['format', 'version', 'profile', 'config']) || document.format !== format ||
                    document.version !== 1 || !validKeys(document.profile, profileKeys) ||
                    !validProfile(document.profile) || !document.profile.name || !validConfiguration(document.config, ai)) {
                    return bad('Invalid bot profile or personality document.');
                }
                const target = create(document.profile, document.config);
                record.run(Date.now(), actor, 'bot.' + action, target, '{}');
                return result(201, details(bot.get(target)));
            }
            if (typeof id !== 'string' || id.length > 36) return bad('Invalid bot account.');
            const row = bot.get(id);
            if (!row) return result(404);
            if (action === 'export') {
                const config = readConfig(row);
                delete config.ai_overrides.provider_id;
                config.custom_attributes = config.custom_attributes.filter(attribute => attribute.visibility !== 'private');
                return result(200, { format, version: 1, profile: selectProfile.get(id), config });
            }
            if (action === 'clone') {
                if (!validProfile({ name: request.name })) return bad('Enter a name up to 32 characters.');
                const target = create({ ...selectProfile.get(id), name: request.name }, readConfig(row));
                record.run(Date.now(), actor, 'bot.clone', target, JSON.stringify({ source: id }));
                return result(201, details(bot.get(target)));
            }
            if (revision !== row.revision) return result(409, { error: 'Bot changed. Reopen the editor before saving.' });
            if (action === 'save') {
                if (!validKeys(request.profile, profileKeys) || !validProfile(request.profile) || !request.profile.name ||
                    typeof request.ai_enabled !== 'boolean' || !validConfiguration(request.config, ai)) {
                    return bad('Check profile values, settings, attribute types, time ranges and limits.');
                }
                write(id, { ...selectProfile.get(id), ...request.profile, name: request.profile.name.trim() }, request.config, request.ai_enabled);
            } else if (action === 'archive') {
                if (typeof request.archived !== 'boolean') return bad('Invalid archive state.');
                db.prepare('UPDATE accounts SET disabled = ? WHERE id = ?').run(Number(request.archived), id);
                if (request.archived) revokeSessions(id);
                notifyPresence(id);
            } else return bad('Unknown bot action.');
            record.run(Date.now(), actor, 'bot.' + action, id, action === 'archive' ? JSON.stringify({ archived: request.archived }) : '{}');
            return result(200, details(bot.get(id)));
        });
    }
    return {
        botAction: action,
        bots({ id, search, after, archived, ai: enabledFilter }) {
            if (id) {
                const row = bot.get(id);
                return row ? result(200, details(row)) : result(404);
            }
            const size = 30;
            const rows = db.prepare(`SELECT a.id, p.name, a.disabled AS archived, b.ai_enabled, b.revision
                FROM accounts a JOIN profiles p ON p.id = a.id JOIN odigo_bot_profiles b ON b.account_id = a.id
                WHERE a.account_type = 'bot' AND a.id > ? AND instr(lower(p.name), lower(?)) > 0
                AND (? IS NULL OR a.disabled = ?) AND (? IS NULL OR b.ai_enabled = ?) ORDER BY a.id LIMIT ?`)
                .all(after, search, archived, archived, enabledFilter, enabledFilter, size + 1);
            return result(200, { bots: rows.slice(0, size), next: rows.length > size ? rows[size - 1].id : null,
                editor: { fields, profileOptions, maxAvatarId, days, attributeLimit, attributeTypes, visibilities, botPromptLimit, providers: ai.options(), defaultProviderId: ai.defaultProviderId() } });
        },
    };
}
