import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { openRadarStore } from '../radar-storage.mjs';

const lana = JSON.parse(readFileSync(new URL('./lana-personality.json', import.meta.url), 'utf8'));
const cli = fileURLToPath(new URL('./seed-bot.mjs', import.meta.url));
const doc = config => ({ format: 'odigo-bot-personality', version: 2, profile: {}, config });

test('bot defaults, portable templates, history, activation and CLI survive schema 11 migration', async t => {
    const directory = mkdtempSync(join(tmpdir(), 'odigo-bots-'));
    const path = join(directory, 'bots.sqlite');
    const previousPath = process.env.RADAR_DB_PATH;
    process.env.RADAR_DB_PATH = path;
    let store = openRadarStore(path);
    t.after(() => {
        store?.close();
        if (previousPath === undefined) delete process.env.RADAR_DB_PATH;
        else process.env.RADAR_DB_PATH = previousPath;
        rmSync(directory, { recursive: true, force: true });
    });
    const admin = randomUUID();
    const human = randomUUID();
    store.register({ id: admin, name: 'Admin', email: 'admin@example.test', passwordHash: 'unused' });
    store.register({ id: human, name: 'Human', email: 'human@example.test', passwordHash: 'unused' });
    assert.ok(store.operations.bootstrap('admin@example.test'));
    const action = (request, status = 200) => {
        const result = store.operations.botAction(admin, request);
        assert.equal(result.status, status, JSON.stringify(result.data));
        return result.data;
    };
    const create = (method, name, extra = {}) =>
        action({ action: 'create_personality', method, ...extra, profile: { name, ...extra.profile } }, 201);
    const details = id => store.operations.bots({ id }).data;
    const target = create('blank', 'Lana', { profile: { avatar_id: 2 } });
    assert.notEqual(target.id, lana.id);
    store.close();
    store = null;
    const v11 = new DatabaseSync(path);
    v11.exec(`DROP TABLE odigo_message_push; DROP TABLE odigo_push_devices; DROP TABLE odigo_push_stats;
        DROP TRIGGER odigo_bot_cancel_deactivated; DROP TABLE odigo_bot_history; DROP TABLE odigo_bot_templates;
        ALTER TABLE odigo_bot_profiles DROP COLUMN management_active;
        ALTER TABLE odigo_bot_profiles DROP COLUMN template_id;
        PRAGMA user_version=11;`);
    v11.close();
    store = openRadarStore(path);
    assert.deepEqual(details(target.id), target);
    assert.equal(store.operations.botAction(human, { action: 'library' }).status, 403);

    const { templates } = action({ action: 'library' });
    const factory = templates.find(template => template.id === 'factory').document;
    const first = create('default', 'First');
    assert.equal(first.config.personality_prompt, factory.config.personality_prompt);
    assert.equal(first.ai_enabled, false);
    const custom = action({ action: 'save_template', id: 'active', revision: 0, document: doc({
        personality_prompt: 'Добар дан\nZdravo!',
        personality_settings: { humor: 0 },
        communication_settings: { typing_indicator: false },
    }) });
    assert.equal(custom.revision, 1);
    assert.equal(details(first.id).config.personality_prompt, factory.config.personality_prompt);
    const second = create('default', 'Second');
    assert.equal(second.config.personality_settings.humor, 0);
    assert.equal(second.config.communication_settings.typing_indicator, false);
    const fill = { action: 'personality', source: 'template', template_id: 'factory', template_revision: 0,
        mode: 'fill', id: second.id, revision: second.revision };
    action(fill);
    assert.equal(details(second.id).config.personality_settings.humor, 0);
    assert.equal(details(second.id).config.communication_settings.typing_indicator, false);
    assert.equal(details(second.id).config.personality_settings.empathy, factory.config.personality_settings.empathy);
    action({ action: 'save_template', id: 'active', revision: 1, template_id: 'factory' });
    const named = action({ action: 'save_template', name: 'Copy', document: factory });
    assert.equal(create('template', 'Third', { template_id: named.id }).config.personality_prompt, factory.config.personality_prompt);
    action({ action: 'delete_template', id: named.id, revision: named.revision });
    action({ action: 'create_personality', method: 'default', profile: {} }, 400);
    action({ action: 'create_personality', method: 'default', profile: { name: 'second' } }, 409);

    const input = { action: 'personality', source: 'template', template_id: 'lana', template_revision: 0,
        id: target.id, revision: target.revision, include_private: true };
    const preview = action({ ...input, preview: true });
    assert.equal(preview.changed, true);
    assert.equal(details(target.id).revision, target.revision);
    const updated = action(input);
    assert.equal(updated.profile.name, 'Lana');
    assert.equal(updated.profile.avatar_id, target.profile.avatar_id);
    assert.equal(updated.config.personality_prompt, lana.config.personality_prompt);
    assert.deepEqual(updated.config.custom_attributes, lana.config.custom_attributes);
    assert.equal(updated.ai_enabled, false);
    action(input, 409);
    const again = action({ ...input, revision: updated.revision });
    assert.equal(again.revision, updated.revision);
    const exported = action({ action: 'portable_export', id: target.id });
    assert.equal(Object.hasOwn(exported.config.ai_overrides, 'provider_id'), false);
    assert.ok(exported.config.custom_attributes.every(attribute => attribute.visibility === 'public'));
    const imported = create('import', 'Exported', { document: exported });
    assert.equal(imported.config.personality_prompt, lana.config.personality_prompt);
    const cloned = create('clone', 'Clone', { source_id: target.id, sections: ['personality_prompt'] });
    assert.equal(cloned.config.personality_prompt, lana.config.personality_prompt);
    assert.notEqual(cloned.profile.avatar_id, updated.profile.avatar_id);
    for (const invalid of [null, { ...exported, version: 999 }, doc({ secret: 'invalid' })]) {
        action({ action: 'validate_document', document: invalid }, 400);
    }
    assert.equal(action({ action: 'validate_document', document: lana, include_private: true }).config.personality_prompt,
        lana.config.personality_prompt);

    const [snapshot] = action({ action: 'history', id: target.id });
    const restored = action({ action: 'personality', source: 'restore', mode: 'replace', snapshot_id: snapshot.id,
        id: target.id, revision: updated.revision });
    assert.equal(restored.config.personality_prompt, target.config.personality_prompt);
    assert.equal(restored.profile.avatar_id, target.profile.avatar_id);
    assert.equal(action({ action: 'readiness', id: target.id }).ready, false);
    assert.equal((await store.operations.botTest(admin, { id: target.id, transcript: [], message: 'Hello' })).status, 409);
    const inactive = action({ action: 'activation', id: target.id, revision: restored.revision, enabled: false });
    assert.equal(inactive.active, false);
    action({ action: 'activation', id: target.id, revision: inactive.revision, enabled: true }, 409);
    assert.equal(action({ action: 'validate_document', document: doc({ personality_prompt: 'x'.repeat(132000) }) }, 400).error.length > 0, true);

    store.close();
    store = null;
    const command = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env: process.env });
    assert.match(command('--help').stdout, /--bot-id/);
    assert.match(command('--list').stdout, /Lana/);
    assert.match(command('lana', '--dry-run').stdout, /No changes/);
    assert.match(command('lana', '--bot-id', target.id).stdout, /Seeded bot/);
    assert.match(command('lana').stdout, /already matches/);
    assert.notEqual(command('lana', '--bot-id', human).status, 0);
    store = openRadarStore(path);
    assert.equal(details(target.id).active, false);
    assert.deepEqual(details(target.id).config.custom_attributes, lana.config.custom_attributes);

    let calls = 0;
    let received;
    const provider = createServer(async (request, response) => {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        received = JSON.parse(Buffer.concat(chunks));
        calls++;
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ model: 'test/model', choices: [{ message: { content: 'Zdravo!' } }],
            usage: { prompt_tokens: 9, completion_tokens: 3 } }));
    }).listen(0, '127.0.0.1');
    await once(provider, 'listening');
    const endpoint = `http://127.0.0.1:${provider.address().port}/v1`;
    const oldEndpoints = process.env.ODIGO_AI_LOCAL_ENDPOINTS;
    process.env.ODIGO_AI_LOCAL_ENDPOINTS = endpoint;
    t.after(() => {
        provider.close();
        if (oldEndpoints === undefined) delete process.env.ODIGO_AI_LOCAL_ENDPOINTS;
        else process.env.ODIGO_AI_LOCAL_ENDPOINTS = oldEndpoints;
    });
    const ai = store.operations.ai;
    const configured = await ai.action(admin, { action: 'create', name: 'Test provider', base_url: endpoint, enabled: true,
        default_model: 'test/model', timeout_ms: 2000, max_concurrent_requests: 1,
        input_price_per_million: 0, output_price_per_million: 0, credential_action: 'keep', credential_mode: 'none' });
    assert.equal(configured.status, 201, JSON.stringify(configured.data));
    const settings = await ai.action(admin, { ...ai.settings(), action: 'settings', global_enabled: true,
        default_provider_id: configured.data.id });
    assert.equal(settings.status, 200, JSON.stringify(settings.data));
    const testChat = { id: first.id, message: 'Zdravo iz izolovanog testa' };
    assert.equal((await store.operations.botTest(admin, testChat)).data.offline, true);
    assert.equal(calls, 0);
    const reply = await store.operations.botTest(admin, { ...testChat, live: true });
    assert.equal(reply.status, 200, JSON.stringify(reply.data));
    assert.equal(reply.data.text, 'Zdravo!');
    assert.equal(reply.data.input_tokens, 9);
    assert.match(received.messages[0].content, /Respond naturally/);
    assert.equal(calls, 1);
    const db = new DatabaseSync(path, { readOnly: true });
    try {
        assert.equal(db.prepare('SELECT count(*) AS total FROM messages').get().total, 0);
        assert.equal(db.prepare('SELECT count(*) AS total FROM odigo_ai_jobs').get().total, 0);
        assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    } finally {
        db.close();
    }
});
