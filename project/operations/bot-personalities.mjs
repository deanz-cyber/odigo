import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

export const personalityFormat = 'odigo-bot-personality';
const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8').replace(/^\uFEFF/, ''));
const factory = read('./bot-templates/default.json');
const lana = read('./lana-personality.json');
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const privateAttribute = attribute => attribute.visibility !== 'public';
const environmentKeys = new Set(['name', 'avatar_id', 'provider_id']);

export function migrateBotPersonalities(db) {
    db.exec(`
        ALTER TABLE odigo_bot_profiles ADD COLUMN management_active INTEGER NOT NULL DEFAULT 1 CHECK(management_active IN (0,1));
        ALTER TABLE odigo_bot_profiles ADD COLUMN template_id TEXT;
        CREATE TRIGGER odigo_bot_cancel_deactivated AFTER UPDATE OF management_active ON odigo_bot_profiles
            WHEN OLD.management_active = 1 AND NEW.management_active = 0
            BEGIN
                UPDATE odigo_ai_jobs SET status=CASE WHEN status='processing' THEN status ELSE 'cancelled' END,
                    error_code='eligibility_changed', updated_at=CAST(unixepoch('subsec')*1000 AS INTEGER)
                    WHERE bot_id=NEW.account_id AND status IN ('pending','retry','processing');
            END;
        CREATE TABLE odigo_bot_templates (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, category TEXT NOT NULL,
            document TEXT NOT NULL CHECK(json_valid(document)), revision INTEGER NOT NULL,
            updated_at INTEGER NOT NULL, actor TEXT NOT NULL
        ) STRICT;
        CREATE TABLE odigo_bot_history (
            id INTEGER PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
            revision INTEGER NOT NULL, operation TEXT NOT NULL, actor TEXT NOT NULL,
            created_at INTEGER NOT NULL, document TEXT NOT NULL CHECK(json_valid(document))
        ) STRICT;
        CREATE INDEX odigo_bot_history_account ON odigo_bot_history(account_id, id DESC);
    `);
}

export function portable(profile, config, includePrivate = false) {
    const document = { format: personalityFormat, version: 2, profile: { ...profile }, config: structuredClone(config) };
    delete document.config.ai_overrides?.provider_id;
    if (!includePrivate && document.config.custom_attributes) {
        document.config.custom_attributes = document.config.custom_attributes.filter(attribute => !privateAttribute(attribute));
    }
    return document;
}

const builtins = [
    { id: 'factory', name: 'Factory Default', document: factory },
    { id: 'lana', name: 'Lana', document: portable(lana.profile, lana.config, true) },
];
export const builtinPersonalities = builtins.map(({ id, name }) => ({ id, name }));

export function openBotPersonalities(db) {
    const readTemplate = db.prepare('SELECT * FROM odigo_bot_templates WHERE id = ?');
    const decode = row => row && { ...row, document: JSON.parse(row.document) };
    function template(id) {
        const saved = decode(readTemplate.get(id));
        if (saved) return saved;
        if (id === 'active') return { ...builtins[0], id, name: 'Active Default', revision: 0 };
        return builtins.find(item => item.id === id);
    }
    return {
        template,
        library: () => [template('active'), ...builtins, ...db.prepare(
            "SELECT * FROM odigo_bot_templates WHERE id <> 'active' ORDER BY name, id").all().map(decode)],
        saveTemplate({ id, name, description, category, document, actor, revision }) {
            const current = id ? template(id) : null;
            if (id && (!current || !Number.isInteger(current.revision) || revision !== current.revision)) return null;
            id ??= randomUUID();
            if (current?.revision && isDeepStrictEqual(
                { name, description, category, document }, {
                    name: current.name, description: current.description, category: current.category, document: current.document,
                })) return current;
            db.prepare(`INSERT INTO odigo_bot_templates VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET name=excluded.name, description=excluded.description,
                category=excluded.category, document=excluded.document, revision=excluded.revision,
                updated_at=excluded.updated_at, actor=excluded.actor`)
                .run(id, name, description, category, JSON.stringify(document), (current?.revision ?? 0) + 1, Date.now(), actor);
            return template(id);
        },
        deleteTemplate: (id, revision) => db.prepare(
            "DELETE FROM odigo_bot_templates WHERE id <> 'active' AND id = ? AND revision = ?").run(id, revision).changes,
        snapshot(bot, operation, actor) {
            db.prepare('INSERT INTO odigo_bot_history(account_id, revision, operation, actor, created_at, document) VALUES (?, ?, ?, ?, ?, ?)')
                .run(bot.id, bot.revision, operation, actor, Date.now(), JSON.stringify(portable(bot.profile, bot.config, true)));
            db.prepare(`DELETE FROM odigo_bot_history WHERE account_id = ? AND id NOT IN (
                SELECT id FROM odigo_bot_history WHERE account_id = ? ORDER BY id DESC LIMIT 30)`).run(bot.id, bot.id);
        },
        history: id => db.prepare('SELECT id, revision, operation, actor, created_at FROM odigo_bot_history WHERE account_id = ? ORDER BY id DESC').all(id),
        snapshotDocument: (id, snapshot) => decode(db.prepare(
            'SELECT document FROM odigo_bot_history WHERE account_id = ? AND id = ?').get(id, snapshot))?.document,
    };
}

export function combinePersonality(current, incoming, sections, mode, { preserveIdentity = false, preservePrivate = false } = {}) {
    const profile = { ...current.profile };
    const config = structuredClone(current.config);
    const assign = (target, key, value) => {
        if (mode !== 'replace' && object(target[key]) && object(value)) {
            for (const [field, item] of Object.entries(value)) assign(target[key], field, item);
            return;
        }
        if (mode !== 'fill' || !Object.hasOwn(target, key)) target[key] = value;
    };
    if (sections.includes('profile')) {
        for (const [key, value] of Object.entries(incoming.profile)) {
            if (!preserveIdentity || !environmentKeys.has(key)) assign(profile, key, value);
        }
    }
    for (const key of sections) {
        if (!Object.hasOwn(incoming.config, key)) continue;
        const value = incoming.config[key];
        if (key === 'custom_attributes') {
            const attributes = new Map(config[key].map(item => [item.key.toLowerCase(), item]));
            if (mode === 'replace') {
                for (const [name, item] of attributes) {
                    if (!preservePrivate || !privateAttribute(item)) attributes.delete(name);
                }
            }
            for (const item of value) {
                const name = item.key.toLowerCase();
                if ((mode !== 'fill' || !attributes.has(name)) &&
                    (!preservePrivate || (!privateAttribute(item) &&
                        !(attributes.has(name) && privateAttribute(attributes.get(name)))))) attributes.set(name, item);
            }
            config[key] = [...attributes.values()];
        } else if (object(value)) {
            const previous = config[key];
            const next = mode === 'replace' ? {} : { ...previous };
            for (const [field, item] of Object.entries(value)) assign(next, field, item);
            if (key === 'ai_overrides' && (Object.hasOwn(previous, 'provider_id') ||
                Object.hasOwn(previous, 'model') || previous.inherit_global === false)) {
                for (const field of ['provider_id', 'inherit_global', 'model']) {
                    if (Object.hasOwn(previous, field)) next[field] = previous[field];
                    else delete next[field];
                }
            }
            config[key] = next;
        } else {
            assign(config, key, value);
        }
    }
    return { profile, config };
}

export function personalityDiff(before, after, path = '') {
    if (object(before) && object(after)) {
        return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap(key =>
            personalityDiff(before[key], after[key], path ? path + '.' + key : key));
    }
    return [{ path, before, after, change: isDeepStrictEqual(before, after) ? 'preserved' :
        before === undefined ? 'added' : after === undefined ? 'removed' : 'changed' }];
}
