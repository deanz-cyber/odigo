import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openRadarStore } from '../radar-storage.mjs';

test('FCM call jobs survive a restart and are claimed once across Passenger workers', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'odigo-call-push-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const filename = join(directory, 'calls.sqlite');
    const credentials = join(directory, 'firebase.json');
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    await writeFile(credentials, JSON.stringify({ project_id: 'odigo-7', client_email: 'fixture@example.test',
        private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }));
    process.env.ODIGO_CALLS_ENABLED = '1';
    process.env.ODIGO_FIREBASE_CREDENTIALS = credentials;
    const deliveries = [];
    let fail = true;
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        if (url === 'https://oauth2.googleapis.com/token') {
            return Response.json({ access_token: 'test-token', expires_in: 3600 });
        }
        assert.equal(url, 'https://fcm.googleapis.com/v1/projects/odigo-7/messages:send');
        deliveries.push(JSON.parse(options.body).message);
        return Response.json({}, { status: fail ? 503 : 200 });
    });
    const caller = randomUUID(), callee = randomUUID(), device = randomUUID();
    const setup = openRadarStore(filename);
    let id, binding;
    try {
        for (const [account, name] of [[caller, 'Caller'], [callee, 'Callee']]) {
            setup.register({ id: account, email: account + '@example.test', name, gender: '', passwordHash: 'fixture' });
        }
        binding = setup.subscribePush(callee, setup.createSession(callee), device, 'fixture-device').binding;
        id = setup.calls.action(caller, { action: 'invite', peer: callee }, () => true).body.call.id;
    } finally { setup.close(); }
    const first = openRadarStore(filename);
    const second = openRadarStore(filename);
    const db = new DatabaseSync(filename);
    try {
        const drain = store => store.callPush.drain(new URL('https://example.test'), AbortSignal.timeout(3000), id);
        await Promise.all([drain(first), drain(second)]);
        assert.equal(deliveries.length, 1);
        assert.equal(db.prepare('SELECT attempts FROM odigo_call_push').get().attempts, 1);
        db.prepare('UPDATE odigo_call_push SET due=?').run(Date.now() - 1);
        fail = false;
        await drain(second);
        assert.equal(deliveries.length, 2);
        assert.deepEqual(deliveries[1].data, { type: 'call', event: 'ring', id, account: callee, binding, origin: 'https://example.test' });
        assert.deepEqual(first.callPush.check({ id, device, binding, action: 'decline' }), { declined: true });
        await drain(second);
        assert.equal(deliveries.at(-1).data.event, 'stop');
        assert.equal(db.prepare('SELECT count(*) AS count FROM odigo_call_push').get().count, 0);
    } finally {
        db.close();
        second.close();
        first.close();
    }
});
