import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { openRadarStore } from '../radar-storage.mjs';

const [filename, actor, ...options] = process.argv.slice(2);
if (!filename || !actor || options.some(option => option !== '--overwrite') || options.length > 1) {
    throw new Error('Usage: node project/operations/seed-bot.mjs <seed.json> <admin-account-id> [--overwrite]');
}
const seed = JSON.parse((await readFile(filename, 'utf8')).replace(/^\uFEFF/, ''));
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
if (!isRecord(seed) || seed.version !== 1 || typeof seed.id !== 'string' || !Number.isSafeInteger(seed.expected_revision) ||
    seed.expected_revision < 0 || typeof seed.expected_name !== 'string' || typeof seed.ai_enabled !== 'boolean') {
    throw new Error('Invalid bot seed identity, version, revision or AI flag.');
}
if (!isRecord(seed.profile) || !isRecord(seed.config) ||
    (Object.hasOwn(seed.config, 'custom_attributes') && (!Array.isArray(seed.config.custom_attributes) ||
        seed.config.custom_attributes.some(attribute => typeof attribute?.key !== 'string')))) {
    throw new Error('Invalid bot seed profile, configuration or attribute keys.');
}
const store = openRadarStore(undefined, { requireExisting: true, requireCurrent: true });
try {
    const { data: bot, status } = store.operations.bots({ id: seed.id });
    if (status !== 200 || bot.archived || bot.profile.name !== seed.expected_name) {
        throw new Error('Target ID does not match the expected active bot.');
    }
    const profile = { ...bot.profile, ...seed.profile, avatar_id: bot.profile.avatar_id };
    const config = { ...bot.config };
    for (const [key, value] of Object.entries(seed.config)) {
        if (key === 'custom_attributes') {
            const imported = new Set(value.map(attribute => attribute.key.toLowerCase()));
            config[key] = [...bot.config[key].filter(attribute => !imported.has(attribute.key.toLowerCase())), ...value];
        } else if (isRecord(value) && isRecord(config[key])) {
            config[key] = { ...config[key], ...value };
        } else {
            config[key] = value;
        }
    }
    if (isDeepStrictEqual(profile, { ...bot.profile }) && isDeepStrictEqual(config, bot.config) &&
        seed.ai_enabled === bot.ai_enabled) {
        console.log(`Bot ${bot.id} already matches the seed; no changes.`);
    } else {
        if (!options.includes('--overwrite') && bot.revision !== seed.expected_revision) {
            throw new Error('Bot revision does not match the seed baseline; administrator changes were preserved.');
        }
        const result = store.operations.botAction(actor, {
            action: 'save', id: bot.id, revision: bot.revision, profile, config, ai_enabled: seed.ai_enabled,
        });
        if (result.status !== 200) throw new Error(result.data?.error ?? `Bot save failed (HTTP ${result.status}).`);
        console.log(`Seeded bot ${bot.id}; revision ${result.data.revision}.`);
    }
} finally {
    store.close();
}
