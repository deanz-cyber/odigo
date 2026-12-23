import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

// Create the pre-upgrade schema by registering with the new server, then drop
// only the additive administration tables before actually opening the upgraded database.
test('Public Odigo site and administration on the shared production entry point', { timeout: 30_000 }, async t => {
    const dir = await mkdtemp(join(tmpdir(), 'odigo-operations-'));
    const dbPath = join(dir, 'data.sqlite');
    process.env.RADAR_DB_PATH = dbPath;
    const { openRadarStore } = await import('../radar-storage.mjs');
    const { hashPassword } = await import('../radar-auth.mjs');
    const password = 'Server-integration-test-1234';
    const adminEmail = 'admin@example.test';
    const memberEmail = 'member@example.test';
    const adminId = randomUUID();
    const memberId = randomUUID();
    const hash = await hashPassword(password);
    const oldStore = openRadarStore(dbPath);
    oldStore.register({ id: adminId, name: 'Site Admin', email: adminEmail, passwordHash: hash });
    oldStore.register({ id: memberId, name: 'Test Member', email: memberEmail, passwordHash: hash });
    oldStore.setContact(adminId, memberId, true);
    assert.ok(oldStore.sendMessage(adminId, memberId, 'Saved before upgrade', randomUUID()));
    oldStore.close();
    const oldDb = new DatabaseSync(dbPath);
    oldDb.exec('DROP TABLE odigo_settings; DROP TABLE odigo_admin_roles; DROP TABLE odigo_admin_events;');
    oldDb.close();

    const { createPublicServer } = await import('../server.mjs');
    const server = createPublicServer('https://odigo.run.place');
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(async () => {
        try {
            const closed = once(server, 'close');
            server.close();
            server.closeAllConnections();
            await closed;
        } finally {
            await rm(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
        }
    });

    // Send the same headers supplied by the HTTPS reverse proxy.
    const { request } = await import('node:http');
    const call = (path, { method = 'GET', token, body } = {}) => new Promise((resolve, reject) => {
        const req = request({
            host: '127.0.0.1', port: server.address().port, path, method, agent: false, timeout: 5000,
            headers: {
                host: 'odigo.run.place', 'x-forwarded-proto': 'https',
                ...(token ? { authorization: 'Bearer ' + token } : {}),
                ...(body ? { 'content-type': 'application/json' } : {}),
            },
        }, res => {
            const chunks = [];
            res.on('data', c => chunks.push(c));
            res.on('end', () => {
                const text = Buffer.concat(chunks).toString();
                const data = res.headers['content-type']?.includes('application/json') && text ? JSON.parse(text) : text;
                resolve({ status: res.statusCode, headers: res.headers, data });
            });
        });
        req.on('timeout', () => req.destroy(new Error('HTTP request timed out')));
        req.on('error', reject);
        req.end(body ? JSON.stringify(body) : undefined);
    });
    const post = (path, body, token) => call('/api/' + path, { method: 'POST', body, token });
    async function login(email) {
        const response = await post('login', { email, password });
        assert.equal(response.status, 200);
        return response.data.token;
    }

    await t.test('Landing, Classic, Mobile shell, admin sign-in and scripts have public routes', async () => {
        for (const [path, marker] of Object.entries({
            '/': 'Open Odigo Classic', '/classic/': '/app.js', '/mobile/': 'Odigo Mobile',
            '/admin/': 'Administration', '/operations/panel.js': 'Authorization',
        })) {
            const res = await call(path);
            assert.equal(res.status, 200, path);
            assert.ok(res.data.includes(marker), path);
        }
        for (const path of ['/admin', '/classic', '/mobile']) {
            const res = await call(path, { method: 'HEAD' });
            assert.equal(res.status, 308);
            assert.equal(res.headers.location, path + '/');
        }
        assert.equal((await call('/mobile/missing')).status, 404);
    });

    let adminToken, memberToken;
    await t.test('Bootstrap preserves pre-upgrade users, history and contacts and revokes pre-promotion sessions', async () => {
        const previousSession = await login(adminEmail);
        assert.equal((await call('/api/admin/settings', { token: previousSession })).status, 403);
        const bootstrap = email => spawnSync(process.execPath, [fileURLToPath(new URL('./bootstrap.mjs', import.meta.url)), email],
            { env: process.env, encoding: 'utf8' });
        const first = bootstrap(adminEmail);
        assert.equal(first.status, 0, first.stderr);
        assert.equal(bootstrap(memberEmail).status, 1);
        assert.equal((await post('session', {}, previousSession)).status, 401);
        adminToken = await login(adminEmail);
        memberToken = await login(memberEmail);
        assert.equal((await call('/api/admin/session', { token: adminToken })).data.role, 'admin');
        assert.equal((await post('sync', {}, memberToken)).data.messages[0].text, 'Saved before upgrade');
        assert.equal((await post('mobile/contacts', {}, adminToken)).data[0].id, memberId);
    });

    await t.test('Admin API rejects guests and ordinary accounts for every method', async () => {
        const routes = [
            ['GET','session'], ['GET','overview'], ['GET','users'], ['PATCH','users'],
            ['GET','settings'], ['PUT','settings'], ['GET','audit'], ['POST','impersonate'],
        ];
        for (const [method, path] of routes) {
            assert.equal((await call('/api/admin/' + path, { method })).status, 401);
            assert.equal((await call('/api/admin/' + path, { method, token: memberToken })).status, 403);
        }
    });

    await t.test('Account details and audited sign-in preserve the original session', async () => {
        const options = { token: adminToken };
        const details = await call('/api/admin/users?id=' + memberId, options);
        assert.equal(details.status, 200);
        assert.equal(details.data.email, memberEmail);
        assert.equal((await call('/api/admin/users?id=missing', options)).status, 404);
        const signedIn = await post('admin/impersonate', { id: memberId }, adminToken);
        assert.equal(signedIn.status, 200);
        const selected = signedIn.data.token;
        assert.equal((await post('session', {}, selected)).data.id, memberId);
        const adminAsUser = (await post('admin/impersonate', { id: adminId }, adminToken)).data.token;
        assert.equal((await post('session', {}, adminAsUser)).data.id, adminId);
        assert.equal((await call('/api/admin/session', { token: adminAsUser })).status, 403);
        assert.equal((await post('logout', {}, selected)).headers['set-cookie'], undefined);
        assert.equal((await post('session', {}, selected)).status, 401);
        assert.equal((await call('/api/admin/session', options)).data.role, 'admin');
        const audit = (await call('/api/admin/audit', options)).data.events;
        assert.ok(audit.some(event => event.action === 'user.impersonate'
            && event.actor === adminId && event.target === memberId));
    });

    await t.test('Operational settings take effect, reject invalid updates and appear in the audit log', async () => {
        const token = adminToken;
        const initial = (await call('/api/admin/settings', { token })).data;
        const changes = { registration: false, headline: 'Configured Odigo', messageMaxLength: 120 };
        const update = body => call('/api/admin/settings', { method: 'PUT', token, body });
        assert.equal((await update({ revision: initial.revision, changes: { pollSeconds: 999 } })).status, 400);
        assert.equal((await update({ revision: initial.revision, changes: { demoProfiles: false } })).status, 400);
        const saved = await update({ revision: initial.revision, changes });
        assert.equal(saved.status, 200);
        assert.equal((await update({ revision: initial.revision, changes })).status, 409);
        assert.equal((await call('/api/site')).data.headline, 'Configured Odigo');
        assert.equal((await post('register', { email: 'another@example.test', name: 'New', password })).status, 403);
        assert.ok((await post('radar', { includeDemo: false }, memberToken)).data.every(person => person.account_type === 'human'));
        assert.equal((await post('messages', { to: 'demo-1', text: 'Hello' }, memberToken)).status, 400);
        assert.equal((await post('messages', { to: adminId, text: 'a'.repeat(121) }, memberToken)).status, 400);
        assert.equal((await post('messages', { to: adminId, text: 'Normal message' }, memberToken)).status, 201);
        const audit = (await call('/api/admin/audit', { token })).data.events;
        assert.deepEqual(audit.find(event => event.action === 'settings.update').details.after, changes);
        const reopened = openRadarStore(dbPath);
        assert.equal(reopened.operations.settings().values.headline, 'Configured Odigo');
        reopened.close();
    });

    await t.test('Role changes and suspension revoke sessions and enforce operator permissions', async () => {
        const patch = body => call('/api/admin/users', { method: 'PATCH', token: adminToken, body });
        assert.equal((await patch({ id: adminId, disabled: true })).status, 400);
        const suspended = await patch({ id: memberId, disabled: true });
        assert.equal(suspended.status, 200);
        assert.equal((await post('admin/impersonate', { id: memberId }, adminToken)).status, 409);
        assert.equal((await post('session', {}, memberToken)).status, 401);
        assert.equal((await post('login', { email: memberEmail, password })).status, 401);
        assert.equal((await post('messages', { to: memberId, text: 'Unavailable' }, adminToken)).status, 400);
        assert.equal((await patch({ id: memberId, disabled: false, role: 'operator' })).status, 200);
        assert.equal((await post('session', {}, memberToken)).status, 401);
        const operatorToken = await login(memberEmail);
        assert.equal((await post('admin/impersonate', { id: memberId }, operatorToken)).status, 403);
        assert.equal((await call('/api/admin/users?q=Test+Member', { token: operatorToken })).data.users[0].role, 'operator');
        assert.equal((await call('/api/admin/audit', { token: operatorToken })).status, 403);
        const denied = await call('/api/admin/users', { method: 'PATCH', token: operatorToken,
            body: { id: adminId, role: 'member' } });
        assert.equal(denied.status, 403);
        assert.equal((await patch({ id: memberId, role: 'member' })).status, 200);
        assert.equal((await call('/api/admin/overview', { token: operatorToken })).status, 401);
    });
});
