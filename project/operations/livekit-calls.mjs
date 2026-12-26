import { randomUUID } from 'node:crypto';

export const callsEnabled = () => (process.env.ODIGO_CALLS_ENABLED ?? process.env.ODIGO_DEV_CALLS) === '1';

export function migrateCalls(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS odigo_calls (
        id TEXT PRIMARY KEY, "from" TEXT NOT NULL, "to" TEXT NOT NULL,
        mode TEXT NOT NULL, state TEXT NOT NULL, expires INTEGER NOT NULL,
        created INTEGER NOT NULL, answered INTEGER, ended INTEGER,
        caller_device TEXT, callee_device TEXT
    );
    CREATE INDEX IF NOT EXISTS odigo_calls_from ON odigo_calls("from", state, created);
    CREATE INDEX IF NOT EXISTS odigo_calls_to ON odigo_calls("to", state, created);
    CREATE INDEX IF NOT EXISTS odigo_calls_expiry ON odigo_calls(expires) WHERE state IN ('ringing', 'accepted');
    CREATE TABLE IF NOT EXISTS odigo_call_reads (
        call_id TEXT PRIMARY KEY REFERENCES odigo_calls(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS odigo_call_push (
        call_id TEXT NOT NULL REFERENCES odigo_calls(id) ON DELETE CASCADE,
        device TEXT NOT NULL REFERENCES odigo_push_devices(device) ON DELETE CASCADE,
        binding TEXT NOT NULL, event TEXT NOT NULL, due INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (call_id, device, event)
    );`);
}

export function openCalls(db, transaction, dispatch, settings) {
    const active = db.prepare(`SELECT * FROM odigo_calls WHERE ("from" = ? OR "to" = ?)
        AND state IN ('ringing', 'accepted')`);
    const get = db.prepare('SELECT * FROM odigo_calls WHERE id = ?');
    const profile = db.prepare('SELECT name, avatar_id FROM profiles WHERE id = ?');
    const present = (call, owner) => {
        if (!call) return null;
        const { caller_device, callee_device, ...publicCall } = call;
        return { ...publicCall, person: profile.get(call.from === owner ? call.to : call.from) };
    };
    const expire = db.prepare(`UPDATE odigo_calls SET state = CASE state WHEN 'ringing' THEN 'missed' ELSE 'ended' END,
        ended = expires WHERE state IN ('ringing', 'accepted') AND expires <= ?`);
    const insert = db.prepare(`INSERT INTO odigo_calls (id, "from", "to", mode, state, expires, created, caller_device)
        VALUES (?, ?, ?, ?, 'ringing', ?, ?, ?)`);
    const history = db.prepare(`SELECT c.*, r.call_id IS NOT NULL AS seen FROM odigo_calls c
        LEFT JOIN odigo_call_reads r ON r.call_id=c.id
        WHERE (("from" = ? AND "to" = ?) OR ("from" = ? AND "to" = ?)) AND ended IS NOT NULL
        ORDER BY created DESC LIMIT 50`);
    const seen = db.prepare(`INSERT OR IGNORE INTO odigo_call_reads SELECT id FROM odigo_calls
        WHERE id=? AND "from"=? AND "to"=? AND state='missed'`);
    const recent = db.prepare(`SELECT * FROM odigo_calls WHERE ("from"=? OR "to"=?) AND ended>=? ORDER BY ended DESC LIMIT 1`);
    const accept = db.prepare(`UPDATE odigo_calls SET state = 'accepted', answered = ?, expires = ?, callee_device = ? WHERE id = ?`);
    const finish = db.prepare('UPDATE odigo_calls SET state = ?, ended = ? WHERE id = ?');
    const claimCaller = db.prepare('UPDATE odigo_calls SET caller_device = ? WHERE id = ?');
    const claimCallee = db.prepare('UPDATE odigo_calls SET callee_device = ? WHERE id = ?');
    const sweep = () => expire.run(Date.now());
    const action = (owner, { peer, action, id, mode, device }, eligible) => transaction(() => {
        const reply = (status, body) => ({ status, body });
        const unavailable = () => reply(409, { error: 'This call is no longer available.' });
        const now = Date.now();
        const client = typeof device === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(device) ? device : null;
        expire.run(now);
        const call = active.get(owner, owner);
        const other = call && (call.from === owner ? call.to : call.from);
        if (action === 'status') {
            const assigned = call && (call.from === owner ? call.caller_device : call.callee_device);
            const visible = (!peer || peer === other) && other && eligible(other) && (!assigned || assigned === client);
            return reply(200, { call: visible ? present(call, owner) : null,
                ...(!peer && !call ? { recent: present(recent.get(owner, owner, now - 8000), owner) } : {}) });
        }
        if (action === 'read' && peer && typeof id === 'string') {
            seen.run(id, peer, owner);
            return reply(200, { read: true });
        }
        if (action === 'history'  && peer) {
            return reply(200, { calls: history.all(owner, peer, peer, owner).map(row => present(row, owner)) });
        }
        if (action === 'invite' && peer) {
            if (call || active.get(peer, peer)) return reply(409, { error: 'A call is already in progress.' });
            const callId = randomUUID();
            const timeout = Number(process.env.ODIGO_CALL_RING_SECONDS ?? settings().callRingSeconds);
            const ringMs = Number.isInteger(timeout) && timeout >= 10 && timeout <= 120 ? timeout * 1000 : 45_000;
            insert.run(callId, owner, peer, mode === 'video' ? 'video' : 'voice', now + ringMs, now, client);
            dispatch(callId, peer, 'ring', now);
            return reply(201, { call: present(get.get(callId), owner) });
        }
        if (!call || other !== peer || call.id !== id) return unavailable();
        const caller = call.from === owner;
        const assigned = caller ? call.caller_device : call.callee_device;
        if (assigned && assigned !== client) return unavailable();
        if (action === 'end') {
            dispatch(id, call.to, 'stop', now);
            finish.run(call.state === 'accepted' ? 'ended' : caller ? 'cancelled' : 'declined', now, id);
            return reply(200, { call: null });
        }
        if (action === 'accept' && !caller && call.state === 'ringing') {
            dispatch(id, call.to, 'stop', now);
            accept.run(now, now + 3_600_000, client, id);
            return reply(200, { call: present(get.get(id), owner) });
        }
        if (action === 'join' && call.state === 'accepted') {
            if (!assigned && client) (caller ? claimCaller : claimCallee).run(client, id);
            return { room: id };
        }
        return reply(400, { error: 'Invalid call action.' });
    });
    return { action, sweep };
}

export async function callAction(store, owner, data) {
    const { LIVEKIT_URL: url, LIVEKIT_API_KEY: key, LIVEKIT_API_SECRET: secret } = process.env;
    if (!callsEnabled() || !url?.startsWith('wss://') || !key || !secret) {
        return { status: 503, body: { error: 'LiveKit is not configured.' } };
    }
    const { calls, voiceCalls, videoCalls } = store.operations.settings().values;
    if (((data.action === 'invite' || data.action === 'join') && !calls) ||
        (data.action === 'invite' && (data.mode === 'video' ? !videoCalls : !voiceCalls))) {
        return { status: 403, body: { error: 'This call mode is disabled.' } };
    }
    const result = store.calls.action(owner, data, peer => store.canUseCalls(peer));
    if (!result.room) {
        if (data.action === 'status' && result.status === 200) result.body.modes = { voice: calls && voiceCalls, video: calls && videoCalls };
        return result;
    }
    const { AccessToken } = await import('livekit-server-sdk');
    const token = new AccessToken(key, secret, { identity: owner, ttl: '2m' });
    token.addGrant({ roomJoin: true, room: result.room, canSubscribe: true, canPublish: true, canPublishData: false });
    return { status: 200, body: { url, token: await token.toJwt() } };
}

export function callDiagnostics(db) {
    const totals = db.prepare(`SELECT
        count(*) FILTER (WHERE state IN ('ringing', 'accepted') AND expires > ?) AS active,
        count(*) FILTER (WHERE answered IS NOT NULL AND (ended IS NOT NULL OR expires <= ?)) AS completed,
        count(*) FILTER (WHERE state = 'missed' OR (state = 'ringing' AND expires <= ?)) AS missed,
        coalesce(sum(coalesce(ended, expires) - answered)
            FILTER (WHERE answered IS NOT NULL AND (ended IS NOT NULL OR expires <= ?)), 0) AS duration
        FROM odigo_calls`);
    return () => {
        const now = Date.now();
        const stats = totals.get(now, now, now, now);
        return { ...stats, average: stats.completed ? Math.round(stats.duration / stats.completed) : 0,
            enabled: callsEnabled(), livekitConfigured: livekitConfigured(),
            firebaseConfigured: Boolean(process.env.ODIGO_FIREBASE_CREDENTIALS) };
    };
}

function livekitConfigured() {
    const { LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET } = process.env;
    return Boolean(LIVEKIT_URL?.startsWith('wss://') && LIVEKIT_API_KEY && LIVEKIT_API_SECRET);
}

export async function checkLivekit() {
    if (!livekitConfigured()) return 'Not configured';
    try {
        const { RoomServiceClient } = await import('livekit-server-sdk');
        const host = new URL(process.env.LIVEKIT_URL);
        host.protocol = 'https:';
        const client = new RoomServiceClient(host.href, process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET, { requestTimeout: 4 });
        await client.listRooms();
        return 'Connected';
    } catch {
        return 'SDK or authenticated connection unavailable';
    }
}
