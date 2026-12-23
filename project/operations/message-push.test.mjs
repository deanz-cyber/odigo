import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openRadarStore } from '../radar-storage.mjs';

test('schema 13 preserves history and sends persisted messages only to current recipient devices', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'odigo-push-'));
    const path = join(dir, 'test.sqlite');
    t.after(() => rm(dir, {recursive: true, force: true}));
    const previous = process.env.ODIGO_FIREBASE_CREDENTIALS;
    const previousPath = process.env.RADAR_DB_PATH;
    process.env.RADAR_DB_PATH = path;
    process.env.ODIGO_FIREBASE_CREDENTIALS = 'unused-with-fake-transport';
    t.after(() => {
        if (previous === undefined) delete process.env.ODIGO_FIREBASE_CREDENTIALS;
        else process.env.ODIGO_FIREBASE_CREDENTIALS = previous;
        if (previousPath === undefined) delete process.env.RADAR_DB_PATH;
        else process.env.RADAR_DB_PATH = previousPath;
    });
    const a = randomUUID(), b = randomUUID();
    const old = openRadarStore(path);
    for (const [id, name] of [[a, 'Alice'], [b, 'Bob']]) {
        old.register({id, email: name + '@example.test', name, gender: '', passwordHash: 'test'});
    }
    const aSession = old.createSession(a), bSession = old.createSession(b);
    old.setContact(b, a, true);
    assert.equal(old.sendMessage(a, b, 'Before migration', randomUUID()), true);
    old.close();
    const db = new DatabaseSync(path);
    db.exec('DROP TABLE odigo_message_push; DROP TABLE odigo_push_devices; DROP TABLE odigo_push_stats; PRAGMA user_version=12');
    const store = openRadarStore(path);
    try {
        assert.equal(db.prepare('PRAGMA user_version').get().user_version, 13);
        assert.ok(store.getSession(bSession));
        assert.equal(store.messages(b, undefined, a).rows.length, 1);
        const first = randomUUID(), second = randomUUID();
        const binding = store.subscribePush(b, bSession, first, 'token-first').binding;
        store.subscribePush(b, bSession, second, 'token-second', true);
        store.subscribePush(a, aSession, randomUUID(), 'token-sender');
        assert.equal(store.subscribePush(b, bSession, first, 'token-first').binding, binding);
        const request = randomUUID();
        assert.equal(store.sendMessage(a, b, 'Private message', request), true);
        assert.equal(store.sendMessage(a, b, 'Private message', request), true);
        assert.equal(store.push.diagnostics().pending, 2);
        const delivered = [];
        const receive = async message => { delivered.push(message); };
        while (await store.push.deliver(receive)) { /* drain the test queue */ }
        assert.deepEqual(delivered.map(message => message.token).sort(), ['token-first', 'token-second']);
        for (const {data, token, topic} of delivered) {
            assert.equal(topic, undefined);
            assert.equal(data.account, b);
            assert.equal(data.peer, a);
            assert.equal(data.preview, token === 'token-second' ? 'Private message' : undefined);
        }
        store.sendMessage(a, b, 'Already read', randomUUID());
        store.markRead(b, a, store.messages(b, undefined, a).rows.at(-1).id);
        assert.equal(await store.push.deliver(receive), false);
        store.sendMessage(a, b, 'Retry', randomUUID());
        await store.push.deliver(async () => { throw new Error('offline'); });
        assert.equal(store.push.diagnostics().retrying, 1);
        await store.push.deliver(async () => { throw Object.assign(new Error('gone'), {unregistered: true}); });
        assert.equal(store.push.diagnostics().invalid, 1);
        assert.ok(store.logout(bSession) !== false);
        assert.equal(store.push.diagnostics().pending, 0);
        const replacement = store.subscribePush(a, aSession, first, 'token-first').binding;
        assert.notEqual(replacement, binding);
    } finally {
        store.close();
        db.close();
    }
});
