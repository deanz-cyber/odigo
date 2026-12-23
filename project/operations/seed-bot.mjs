import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { openRadarStore } from '../radar-storage.mjs';
import { builtinPersonalities } from './bot-personalities.mjs';

const usage = `Usage: node operations/seed-bot.mjs --list | --help
       node operations/seed-bot.mjs lana [--bot-id ID] [--dry-run] [--admin ID]
       node operations/seed-bot.mjs --default --bot-id ID [--dry-run] [--admin ID]
       node operations/seed-bot.mjs --file FILE --bot-id ID [--dry-run] [--admin ID]
       node operations/seed-bot.mjs SOURCE --create --name NAME [--dry-run] [--admin ID]
       node operations/seed-bot.mjs <legacy-seed.json> <admin-id> [--overwrite]`;

function check(result) {
    if (result.status >= 400) throw new Error(result.data?.error ?? `Bot operation failed (HTTP ${result.status}).`);
    return result.data;
}

async function run() {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: {
        list: { type: 'boolean' }, help: { type: 'boolean' }, default: { type: 'boolean' },
        file: { type: 'string' }, 'bot-id': { type: 'string' }, admin: { type: 'string' },
        'dry-run': { type: 'boolean' }, create: { type: 'boolean' }, name: { type: 'string' },
        overwrite: { type: 'boolean' },
    } });
    if (values.help) return console.log(usage);
    if (values.list) return console.log(builtinPersonalities.map(item => `${item.id}\t${item.name}`).join('\n'));
    const [source, legacyActor] = positionals;
    const filename = values.file ?? (source !== 'lana' ? source : undefined);
    const document = filename && JSON.parse((await readFile(filename, 'utf8')).replace(/^\uFEFF/, ''));
    const legacy = Boolean(legacyActor);
    if (Number(Boolean(source === 'lana')) + Number(Boolean(filename)) + Number(Boolean(values.default)) !== 1 ||
        positionals.length > 2 || (values.file && source) ||
        (values.create && (!values.name || values['bot-id'] || legacy)) ||
        (!values.create && values.name) || (values.overwrite && !legacy) ||
        (legacy && (!document || document.version !== 1 || typeof document.id !== 'string' ||
            typeof document.expected_name !== 'string' || !Number.isSafeInteger(document.expected_revision) ||
            document.expected_revision < 0 || typeof document.ai_enabled !== 'boolean' || values.admin || values['bot-id']))) {
        throw new Error(usage);
    }
    const store = openRadarStore(undefined, { requireExisting: true, requireCurrent: true });
    try {
        const operations = store.operations;
        const admins = operations.seedAdministrators();
        const actor = values.admin ?? legacyActor ?? (admins.length === 1 ? admins[0] : null);
        if (!actor || operations.role(actor) !== 'admin') throw new Error('Specify an active administrator with --admin ID.');
        const input = values.default ? { source: 'defaults' } : source === 'lana' ?
            { source: 'template', template_id: 'lana' } : { source: 'import', document };
        const action = (request, extra) => check(operations.botAction(actor, request, extra));
        if (values.create) {
            const creation = { ...input, method: values.default ? 'default' : source === 'lana' ? 'template' : 'import',
                profile: { name: values.name }, include_private: true };
            if (values['dry-run']) {
                action({ ...creation, action: 'preview_creation' });
                return console.log(`Would create bot ${values.name}; no changes.`);
            }
            const created = action({ ...creation, action: 'create_personality' });
            return console.log(`Created bot ${created.id}; revision ${created.revision}.`);
        }
        const id = values['bot-id'] ?? (legacy ? document.id : undefined);
        if (!id && source !== 'lana') throw new Error('Specify the existing bot with --bot-id ID.');
        const target = id ? check(operations.bots({ id })) : action({ action: 'resolve', name: 'Lana' });
        if (target.archived || (legacy && target.profile.name !== document.expected_name)) {
            throw new Error('Target ID does not match the expected unarchived bot.');
        }
        const personality = { ...input, action: 'personality', id: target.id, include_private: true };
        const preview = action({ ...personality, preview: true }, { legacySeed: legacy });
        if (!preview.changed) return console.log(`Bot ${target.id} already matches; no changes.`);
        if (legacy && !values.overwrite && target.revision !== document.expected_revision) {
            throw new Error('Bot revision does not match the legacy seed baseline; administrator changes were preserved.');
        }
        if (values['dry-run']) {
            return console.log(`Bot ${target.id}; revision ${preview.revision}; fields: ${preview.differences.map(item => item.path).join(', ') || 'AI flag'}. No changes.`);
        }
        const updated = action({ ...personality, revision: target.revision, template_revision: preview.template_revision }, { legacySeed: legacy });
        console.log(`Seeded bot ${updated.id}; revision ${updated.revision}.`);
    } finally {
        store.close();
    }
}

try {
    await run();
} catch (error) {
    console.error(error instanceof SyntaxError ? 'Invalid personality JSON.' : error.message);
    process.exitCode = 1;
}
