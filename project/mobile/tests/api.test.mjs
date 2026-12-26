import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { after, before, test } from 'node:test';
import { post, register, startTestServer } from './server.mjs';

let server;
let alice;
let bob;
before(async () => {
    server = await startTestServer();
    alice = await register(server.base, 'Alice');
    bob = await register(server.base, 'Bob');
});
after(async () => { await server?.close(); });

test('/api/version returns the deployed versions without caching', async () => {
    const response = await fetch(server.base + '/api/version');
    const deployed = JSON.parse(await readFile(new URL('../../versions.json', import.meta.url), 'utf8'));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal((await response.json()).web.version, deployed.web.version);
});

test('Classic and Mobile entry points serve independently', async () => {
    const landing = await fetch(server.base + '/');
    const home = await landing.text();
    assert.match(home, /Open Odigo Classic/);
    assert.match(home, /LandingDiscover.png/);
    assert.doesNotMatch(home, /<iframe|studio\.js/);
    const web = await fetch(server.base + '/web');
    assert.equal(web.url,server.base + '/web/');
    assert.match(web.headers.get('x-robots-tag'), /noindex/);
    assert.match(await web.text(), /<iframe src="\/web\/\?embed=1"/);
    for (const mode of ['desktop','standalone','embed']) {
        const client = await fetch(server.base + '/web/?'+mode+'=1');
        const body = await client.text();
        assert.match(body, /mobile\/app\.js/);
        assert.doesNotMatch(body, /<iframe/);
        assert.ok(client.headers.get('content-security-policy').endsWith(mode==='embed' ? "frame-ancestors 'self'" : "frame-ancestors 'none'"));
    }
    const classic = await fetch(server.base + '/classic/');
    assert.equal(classic.status, 200);
    const classicContent = await classic.text();
    assert.match(classicContent, /odigo-classic\.css/);
    assert.doesNotMatch(classicContent, /\/mobile\/app\.js/);
    const redirect = await fetch(server.base + '/mobile', { redirect: 'manual' });
    assert.equal(redirect.status, 308);
    assert.equal(redirect.headers.get('location'), '/mobile/');
    const mobile = await fetch(server.base + '/mobile/');
    assert.match(await mobile.text(), /\/mobile\/app\.js/);
    for (const asset of ['app.js', 'index.css', 'sprites.png', 'wordmark.png', 'icon-192.png', 'icon-512.png']) {
        assert.equal((await fetch(server.base + '/mobile/' + asset)).status, 200, asset);
    }
});

test('Visibility, status, mood and intention use the existing profile and Radar API', async () => {
    await post(server.base, 'sync', {}, bob.token);
    let result = await post(server.base, 'mobile/presence', {
        visibility: 2, status: 'Odsutan', mood: 'Happy', intention: 'Professional',
    }, bob.token);
    assert.equal(result.status, 200);
    const profile = await result.json();
    assert.equal(profile.visibility, 2);
    assert.equal(profile.status, 'Odsutan');
    assert.equal(profile.mood, 'Happy');
    assert.equal(profile.intention, 'Professional');
    result = await post(server.base, 'radar', { includeDemo: false }, alice.token);
    assert.deepEqual(await result.json(), []);
    await post(server.base, 'mobile/presence', { visibility: 1 }, bob.token);
    result = await post(server.base, 'radar', { includeDemo: false, intention: 'Professional' }, alice.token);
    assert.deepEqual((await result.json()).map(person => person.id), [bob.id]);
    result = await post(server.base, 'radar', { includeDemo: false, site: 'radio.example' }, alice.token);
    assert.deepEqual(await result.json(), []);
    result = await post(server.base, 'radar', {}, alice.token);
    const radar = await result.json();
    assert.ok(radar.some(person => person.id === bob.id && person.account_type === 'human'));
    assert.deepEqual(radar.map(person => person.id), [bob.id]);
    assert.ok(radar.every(person => person.demo === false && typeof person.name === 'string'));
});

test('Saved contacts are account-scoped, idempotent and respect hidden status', async () => {
    const route = 'mobile/contacts';
    assert.equal((await post(server.base, route)).status, 401);
    assert.equal((await post(server.base, route, { peer: alice.id, saved: true }, alice.token)).status, 400);
    assert.equal((await post(server.base, route, { peer: 'demo-1', saved: true }, alice.token)).status, 400);
    for (const saved of [true, true]) {
        const rows = await (await post(server.base, route, { peer: bob.id, saved }, alice.token)).json();
        assert.deepEqual(rows.map(row => row.id), [bob.id]);
    }
    assert.deepEqual(await (await post(server.base, route, {}, bob.token)).json(), []);
    await post(server.base, 'mobile/presence', { visibility: 2 }, bob.token);
    const [hidden] = await (await post(server.base, route, {}, alice.token)).json();
    assert.equal(hidden.status, 'Van mreže');
    assert.deepEqual(await (await post(server.base, route, { peer: bob.id, saved: false }, alice.token)).json(), []);
});

test('Private push registration requires a session and is rebound on account changes', async () => {
    const route = 'mobile/push';
    const data = {device: randomUUID(), token: 'example-firebase-installation-token'};
    assert.equal((await post(server.base, route, data)).status, 401);
    assert.equal((await post(server.base, route, {...data, preview: 'true'}, alice.token)).status, 400);
    const first = await (await post(server.base, route, data, alice.token)).json();
    assert.match(first.binding, /^[a-f0-9-]{36}$/);
    const second = await (await post(server.base, route, data, bob.token)).json();
    assert.notEqual(first.binding, second.binding);
    await post(server.base, route, {...data, token: null}, alice.token);
    assert.deepEqual(await (await post(server.base, route, data, bob.token)).json(), second);
    await post(server.base, route, {...data, token: null}, bob.token);
});

test('Long polling observes direct messages, retries are idempotent, read state persists', async () => {
    const { revision } = await (await post(server.base, 'updates', { after: null }, bob.token)).json();
    const pending = post(server.base, 'updates', { after: revision }, bob.token);
    const id = randomUUID();
    for (let retry = 0; retry < 2; retry++) {
        const response = await post(server.base, 'messages', { to: bob.id, text: 'Hello\nhttps://example.test/', requestId: id }, alice.token);
        assert.equal(response.status, 201);
    }
    assert.ok((await (await pending).json()).revision > revision);
    const { messages } = await (await post(server.base, 'history', { peer: alice.id }, bob.token)).json();
    assert.equal(messages.length, 1);
    assert.equal(messages[0].text, 'Hello\nhttps://example.test/');
    assert.equal((await (await post(server.base, 'sync', {}, bob.token)).json()).unread[0].count, 1);
    await post(server.base, 'read', { peer: alice.id, through: messages[0].id }, bob.token);
    assert.deepEqual((await (await post(server.base, 'sync', {}, bob.token)).json()).unread, []);
});

test('Contact groups are private, persist between sessions, and preserve contacts on deletion', async () => {
    const route = 'mobile/groups';
    assert.equal((await post(server.base, route)).status, 401);
    await post(server.base, 'mobile/contacts', { peer: bob.id, saved: true }, alice.token);
    let response = await post(server.base, route, { action: 'create', name: ' Studio ' }, alice.token);
    assert.equal(response.status, 200);
    const [group] = await response.json();
    assert.equal(group.name, 'Studio');
    assert.equal((await post(server.base, route, { action: 'create', name: 'STUDIO' }, alice.token)).status, 409);
    assert.equal((await post(server.base, route, { action: 'rename', id: group.id, name: 'Other' }, bob.token)).status, 404);
    const assign = { action: 'membership', id: group.id, peer: bob.id, member: true };
    assert.equal((await post(server.base, route, assign, bob.token)).status, 404);
    assert.equal((await post(server.base, route, { ...assign, peer: randomUUID() }, alice.token)).status, 404);
    const revision = (await (await post(server.base, 'updates', { after: null }, alice.token)).json()).revision;
    const pending = post(server.base, 'updates', { after: revision }, alice.token);
    const assigned = await (await post(server.base, route, assign, alice.token)).json();
    assert.deepEqual(assigned[0].members, [bob.id]);
    assert.ok((await (await pending).json()).revision > revision);
    assert.deepEqual((await (await post(server.base, route, {}, bob.token)).json()), []);
    const session = await (await post(server.base, 'login', { email: alice.email, password: 'StudioTest-1234' })).json();
    const groups = await (await post(server.base, route, {}, session.token)).json();
    assert.deepEqual(groups, assigned);
    await post(server.base, 'mobile/contacts', { peer: bob.id, saved: false }, alice.token);
    const removed = await (await post(server.base, route, {}, alice.token)).json();
    assert.deepEqual(removed[0].members, []);
    await post(server.base, 'mobile/contacts', { peer: bob.id, saved: true }, alice.token);
    await post(server.base, route, assign, alice.token);
    assert.deepEqual(await (await post(server.base, route, { action: 'remove', id: group.id }, alice.token)).json(), []);
    assert.deepEqual((await (await post(server.base, 'mobile/contacts', {}, alice.token)).json()).map(person => person.id), [bob.id]);
});


test('Presence belongs to a valid session, respects visibility and ends after the last session closes', async () => {
    const viewer = await register(server.base, 'Presence viewer');
    const peer = await register(server.base, 'Presence peer');
    const db = new DatabaseSync(server.database);
    const radar = async () => (await post(server.base, 'radar', { includeDemo: false }, viewer.token)).json();
    const containsPeer = rows => rows.some(person => person.id === peer.id);
    const ageSession = age => db.prepare('UPDATE sessions SET last_used = ? WHERE owner_id = ?')
        .run(Date.now() - age, peer.id);
    try {
        assert.equal(containsPeer(await radar()), true);
        await post(server.base, 'sync', {}, peer.token);
        ageSession(180_000);
        db.prepare('UPDATE profiles SET last_seen = ? WHERE id = ?').run(Date.now() - 180_000, peer.id);
        assert.equal(containsPeer(await radar()), true);
        await post(server.base, 'mobile/presence', { visibility: 2 }, peer.token);
        assert.equal(containsPeer(await radar()), false);
        await post(server.base, 'mobile/presence', { visibility: 1, status: 'Van mreže' }, peer.token);
        assert.equal(containsPeer(await radar()), false);
        await post(server.base, 'mobile/presence', { status: 'Na sastanku' }, peer.token);
        assert.equal((await radar()).find(person => person.id === peer.id).status, 'Na sastanku');

        const second = await (await post(server.base, 'login', { email: peer.email, password: 'StudioTest-1234' })).json();
        await post(server.base, 'logout', {}, peer.token);
        assert.equal(containsPeer(await radar()), true);
        await post(server.base, 'logout', {}, second.token);
        assert.equal(containsPeer(await radar()), false);

        const expired = await (await post(server.base, 'login', { email: peer.email, password: 'StudioTest-1234' })).json();
        ageSession(31 * 60_000);
        db.prepare('UPDATE profiles SET last_seen = ? WHERE id = ?').run(Date.now(), peer.id);
        assert.equal(containsPeer(await radar()), false);
        assert.equal((await post(server.base, 'updates', { after: null }, expired.token)).status, 401);
    } finally {
        db.close();
    }
});

test('Android page preserves query, QR link and HEAD metadata', async () => {
    const response = await fetch(server.base + '/android?source=app', { redirect: 'manual' });
    assert.equal(response.status, 308);
    assert.equal(response.headers.get('location'), '/android/?source=app');
    const page = await fetch(server.base + '/android/');
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /<nav aria-label="Main">/);
    assert.equal(html.match(/href="\/android\/app-odigo\.apk"/g)?.length, 2);
    assert.match(html, /<svg[^>]*aria-label="QR code/);
    const head = await fetch(server.base + '/android/', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(Number(head.headers.get('content-length')), Buffer.byteLength(html));
    assert.equal(await head.text(), '');
});

test('Android beta respects publication, version, channel and withdrawal', async () => {
    const db = new DatabaseSync(server.database);
    const check = async (version, channel = 'beta') => {
        const response = await fetch(server.base + '/api/update-check?platform=android&architecture=universal&channel=' + channel + '&version=' + version);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        return response.json();
    };
    try {
        const id = db.prepare(`INSERT INTO odigo_releases
            (version, channel, platform, architecture, created_at, created_by)
            VALUES ('0.2.2','beta','android','universal',?,?)`).run(Date.now(), alice.id).lastInsertRowid;
        db.prepare(`INSERT INTO odigo_release_packages
            (release_id, filename, url, size, sha512, architecture, created_at)
            VALUES (?, 'test.apk', 'https://example.invalid/test.apk', 10, ?, 'universal', ?)`).run(id, 'a'.repeat(128), Date.now());
        const status = db.prepare('UPDATE odigo_releases SET status=? WHERE id=?');
        assert.equal((await check('0.2.1')).updateAvailable, false);
        status.run('published', id);
        const offer = await check('0.2.1');
        assert.equal(offer.updateAvailable, true);
        assert.equal(offer.version, '0.2.2');
        assert.equal(offer.packages[0].filename, 'test.apk');
        assert.equal((await check('0.2.2')).updateAvailable, false);
        assert.equal((await check('0.2.3')).updateAvailable, false);
        assert.equal((await check('0.2.1', 'stable')).updateAvailable, false);
        status.run('withdrawn', id);
        assert.equal((await check('0.2.1')).updateAvailable, false);
    } finally { db.close(); }
});

test('Public sitemap, robots, canonical metadata and private routes', async () => {
    const {base} = server;
    const map = await (await fetch(base+'/sitemap.xml')).text();
    assert.equal((map.match(/<loc>/g)||[]).length,5);
    assert.ok((await (await fetch(base+'/robots.txt')).text()).includes('Sitemap: '+base+'/sitemap.xml'));
    const titles = new Set();
    for (const path of ['/','/faq/','/features/','/android/','/download/']) {
        assert.ok(map.includes('<loc>'+base+path+'</loc>'));
        const html = await (await fetch(base+path+'?utm_source=qa')).text();
        assert.equal((html.match(/rel="canonical"/g)||[]).length,1);
        assert.ok(html.includes('rel="canonical" href="'+base+path+'"'));
        assert.ok(html.includes('property="og:url" content="'+base+path+'"'));
        titles.add(html.match(/<title>(.*?)<\/title>/)[1]);
    }
    assert.equal(titles.size,5);
    for (const path of ['/classic/','/web/','/mobile/','/admin/','/api/site']) {
        assert.match((await fetch(base+path)).headers.get('x-robots-tag')||'',/noindex/);
    }
});

test('admin settings require an administrator and are never indexed', async () => {
    const url = server.base + '/api/admin/settings';
    const anonymous = await fetch(url);
    assert.equal(anonymous.status, 401);
    const member = await fetch(url, {headers:{Authorization:'Bearer '+alice.token}});
    assert.equal(member.status, 403);
    for (const response of [anonymous, member]) {
        assert.match(response.headers.get('x-robots-tag'), /noindex/);
        assert.deepEqual(Object.keys(await response.json()), ['error']);
    }
});

test('admin draft -> package -> publish -> update notification -> withdraw', async () => {
    const {availableDesktopUpdate} = await import('../../desktop-update.mjs');
    const owner = await register(server.base, 'Release Owner');
    const db = new DatabaseSync(server.database);
    db.prepare("INSERT INTO odigo_admin_roles(account_id,role) VALUES (?, 'admin')").run(owner.id);
    db.close();
    const path = 'admin/releases';
    const create = (route,body) => post(server.base, path+route,body,owner.token);
    const check = () => availableDesktopUpdate(server.base,'2.0.1');
    const draft = await create('',{platform:'desktop',architecture:'x64',channel:'stable',version:'9.5.1'});
    assert.equal(draft.status,201);
    const {id} = await draft.json();
    assert.equal((await create('/publish?id='+id,{})).status,409);
    assert.equal((await create('/packages?release_id='+id,{filename:'Odigo-Windows.zip',
        architecture:'x64',url:'https://odigo.run.place/downloads/Odigo-Windows.zip',sha512:'a'.repeat(128),size:321})).status,201);
    const poll = installed => availableDesktopUpdate('https://odigo.run.place',installed,(url,opts)=>fetch(server.base+url.pathname+url.search,opts));
    assert.equal(await poll('2.0.1'),null);
    assert.equal((await create('/publish?id='+id,{})).status,200);
    assert.equal(await poll('2.0.1'),'9.5.1');
    assert.equal(await poll('9.5.1'),null);
    assert.equal(await check(),null);
    assert.equal((await create('/withdraw?id='+id,{})).status,200);
    assert.equal(await poll('2.0.1'),null);
});

test('Calls are global, atomic, device-scoped and persisted in chat history', async t => {
    const fixture = await startTestServer({
        ODIGO_CALLS_ENABLED: '1', LIVEKIT_URL: 'wss://livekit.example.test',
        LIVEKIT_API_KEY: 'test-key', LIVEKIT_API_SECRET: 'fixture-only-not-a-service-secret',
    });
    t.after(() => fixture.close());
    const a = await register(fixture.base, 'Call Alpha');
    const b = await register(fixture.base, 'Call Beta');
    const c = await register(fixture.base, 'Call Other');
    const call = (user, data) => post(fixture.base, 'mobile/calls', data, user?.token);
    assert.equal((await call(null, { action: 'status' })).status, 401);
    const results = await Promise.all([
        call(a, { action: 'invite', peer: b.id, mode: 'video', device: 'a-phone' }),
        call(b, { action: 'invite', peer: a.id, mode: 'voice', device: 'b-phone' }),
    ]);
    assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
    const [caller, callee] = results[0].status === 201 ? [a, b] : [b, a];
    const id = (await results.find(r => r.status === 201).json()).call.id;
    const offered = await (await call(callee, { action: 'status' })).json();
    assert.equal(offered.call.id, id);
    assert.equal(offered.call.person.name, caller === a ? 'Call Alpha' : 'Call Beta');
    assert.equal((await call(c, { action: 'join', peer: caller.id, id })).status, 409);
    assert.equal((await call(callee, { action: 'join', peer: caller.id, id, device: 'picked' })).status, 400);
    assert.equal((await call(callee, { action: 'accept', peer: caller.id, id, device: 'picked' })).status, 200);
    assert.equal((await (await call(callee, { action: 'status', device: 'other' })).json()).call, null);
    assert.equal((await call(callee, { action: 'join', peer: caller.id, id, device: 'other' })).status, 409);
    const joined = await call(callee, { action: 'join', peer: caller.id, id, device: 'picked' });
    assert.equal(joined.status, 200);
    const { token } = await joined.json();
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
    assert.equal(claims.sub, callee.id);
    assert.equal(claims.video.room, id);
    assert.equal((await call(callee, { action: 'end', peer: caller.id, id, device: 'picked' })).status, 200);
    const second = await (await call(caller, { action: 'invite', peer: callee.id })).json();
    const db = new DatabaseSync(fixture.database);
    try { db.prepare('UPDATE odigo_calls SET expires = ? WHERE id = ?').run(Date.now() - 1, second.call.id); }
    finally { db.close(); }
    const history = () => call(callee, { action: 'history', peer: caller.id }).then(r => r.json());
    assert.deepEqual((await history()).calls.map(row => [row.state, row.seen]), [['missed', 0], ['ended', 0]]);
    await call(callee, { action: 'read', peer: caller.id, id: second.call.id });
    assert.equal((await history()).calls[0].seen, 1);
    assert.equal((await post(fixture.base, 'admin/calls/check', {}, c.token)).status, 403);
    const adminDb = new DatabaseSync(fixture.database);
    try { adminDb.prepare("INSERT INTO odigo_admin_roles(account_id,role) VALUES (?, 'admin')").run(c.id); }
    finally { adminDb.close(); }
    const headers = { Authorization: 'Bearer ' + c.token, 'Content-Type': 'application/json' };
    const overview = await (await fetch(fixture.base + '/api/admin/overview', { headers })).json();
    assert.equal(overview.calls.livekitConfigured, true);
    assert.equal(overview.calls.missed, 1);
    const settingsUrl = fixture.base + '/api/admin/settings';
    const { revision } = await (await fetch(settingsUrl, { headers })).json();
    assert.equal((await fetch(settingsUrl, { method: 'PUT', headers,
        body: JSON.stringify({ revision, changes: { videoCalls: false } }) })).status, 200);
    assert.equal((await call(caller, { action: 'invite', peer: callee.id, mode: 'video' })).status, 403);
    assert.equal((await call(caller, { action: 'status' }).then(response => response.json())).modes.video, false);
});

test('Passenger maintenance migrates an existing database and expires calls with no server', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'odigo-call-maintenance-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const filename = join(directory, 'existing.sqlite');
    const current = new DatabaseSync(server.database);
    try { current.prepare('VACUUM INTO ?').run(filename); }
    finally { current.close(); }
    const legacy = new DatabaseSync(filename);
    const snapshot = db => [
        db.prepare('PRAGMA user_version').get().user_version,
        ...['accounts', 'sessions', 'messages'].map(table => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()),
    ];
    const original = snapshot(legacy);
    legacy.exec('DROP TABLE odigo_call_push; DROP TABLE odigo_call_reads; DROP TABLE odigo_calls;');
    legacy.close();
    const maintenance = () => promisify(execFile)(process.execPath, ['operations/calls-maintenance.mjs'], {
        cwd: new URL('../../', import.meta.url),
        env: { ...process.env, RADAR_DB_PATH: filename, RADAR_PUBLIC_ORIGIN: 'https://example.test',
            ODIGO_CALLS_ENABLED: '1', ODIGO_FIREBASE_CREDENTIALS: '' },
    });
    await maintenance();
    const migrated = new DatabaseSync(filename);
    try {
        assert.deepEqual(snapshot(migrated), original);
        const insert = migrated.prepare(`INSERT INTO odigo_calls (id, "from", "to", mode, state, expires, created)
            VALUES (?, ?, ?, 'voice', ?, ?, 0)`);
        insert.run('ring', alice.id, bob.id, 'ringing', 1);
        insert.run('answered', alice.id, bob.id, 'accepted', 2);
        await maintenance();
        assert.deepEqual(migrated.prepare('SELECT state, ended FROM odigo_calls ORDER BY ended').all()
            .map(row => [row.state, row.ended]), [['missed', 1], ['ended', 2]]);
        assert.equal(migrated.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
        assert.deepEqual(migrated.prepare('PRAGMA foreign_key_check').all(), []);
        assert.deepEqual(snapshot(migrated), original);
    } finally { migrated.close(); }
});

test('Android 2.0.4 call payload and legacy enable flag remain supported', async t => {
    const env = {
        ODIGO_DEV_CALLS: '1', LIVEKIT_URL: 'wss://livekit.example.test',
        LIVEKIT_API_KEY: 'test-key', LIVEKIT_API_SECRET: 'fixture-only-not-a-service-secret',
    };
    const fixture = await startTestServer({ ...env, ODIGO_CALLS_ENABLED: undefined });
    t.after(() => fixture.close());
    const a = await register(fixture.base, 'Legacy Caller');
    const b = await register(fixture.base, 'Legacy Recipient');
    const call = (user, peer, action, id) => post(fixture.base, 'mobile/calls', { peer: peer.id, action, id }, user.token);
    const invite = await call(a, b, 'invite');
    assert.equal(invite.status, 201);
    const { call: { id, mode } } = await invite.json();
    assert.equal(mode, 'voice');
    assert.equal((await (await call(b, a, 'status')).json()).call.id, id);
    assert.equal((await call(b, a, 'accept', id)).status, 200);
    assert.equal((await call(a, b, 'join', id)).status, 200);
    assert.equal((await call(a, b, 'end', id)).status, 200);

    const disabled = await startTestServer({ ...env, ODIGO_CALLS_ENABLED: '0' });
    t.after(() => disabled.close());
    const member = await register(disabled.base, 'Legacy Disabled');
    assert.equal((await post(disabled.base, 'mobile/calls', { action: 'status' }, member.token)).status, 404);
});
