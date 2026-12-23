import { randomUUID } from 'node:crypto';
import { sendFirebaseMessage } from './firebase-push.mjs';

export function migrateMessagePush(db) {
    db.exec(`
        CREATE TABLE odigo_push_devices (
            device TEXT PRIMARY KEY,
            token TEXT UNIQUE NOT NULL,
            owner TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
            session TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
            binding TEXT NOT NULL,
            updated INTEGER NOT NULL,
            preview INTEGER NOT NULL DEFAULT 0 CHECK(preview IN (0,1))
        ) STRICT;
        CREATE INDEX odigo_push_owner ON odigo_push_devices(owner);
        CREATE TABLE odigo_message_push (
            message INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
            device TEXT NOT NULL REFERENCES odigo_push_devices(device) ON DELETE CASCADE,
            binding TEXT NOT NULL,
            due INTEGER NOT NULL,
            attempts INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY(message, device)
        ) STRICT;
        CREATE INDEX odigo_message_push_due ON odigo_message_push(due);
        CREATE TABLE odigo_push_stats (
            id INTEGER PRIMARY KEY CHECK(id=1),
            sent INTEGER NOT NULL DEFAULT 0,
            failed INTEGER NOT NULL DEFAULT 0,
            invalid INTEGER NOT NULL DEFAULT 0,
            last_sent INTEGER,
            last_error TEXT
        ) STRICT;
        INSERT INTO odigo_push_stats(id) VALUES(1);
    `);
}

export function openMessagePush(db, transaction, sessionIdle) {
    const unregister = db.prepare('DELETE FROM odigo_push_devices WHERE device=? AND session=?');
    const existing = db.prepare('SELECT owner,token,binding FROM odigo_push_devices WHERE device=?');
    const remove = db.prepare('DELETE FROM odigo_push_devices WHERE device=? AND binding=?');
    const complete = db.prepare('DELETE FROM odigo_message_push WHERE message=? AND device=? AND binding=?');
    const next = db.prepare(`SELECT q.*, d.token, d.owner, m.sender_id AS peer, p.name AS sender,
        CASE WHEN d.preview=1 THEN substr(m.body,1,140) END AS preview
        FROM odigo_message_push q JOIN odigo_push_devices d USING(device)
        JOIN messages m ON m.id=q.message JOIN profiles p ON p.id=m.sender_id
        JOIN accounts a ON a.id=d.owner JOIN sessions s ON s.token_hash=d.session AND s.owner_id=d.owner
        WHERE q.due<=? AND q.binding=d.binding AND d.owner=m.recipient_id AND a.disabled=0
        AND s.last_used>=? AND NOT EXISTS(SELECT 1 FROM message_reads r WHERE r.owner_id=d.owner AND r.message_id=q.message)
        ORDER BY q.due LIMIT 1`);
    const expire = db.prepare(`DELETE FROM odigo_message_push WHERE due<=? AND (
        NOT EXISTS (SELECT 1 FROM odigo_push_devices d JOIN accounts a ON a.id=d.owner
            JOIN sessions s ON s.token_hash=d.session
            WHERE d.device=odigo_message_push.device AND d.binding=odigo_message_push.binding
            AND s.last_used>=? AND a.disabled=0)
        OR EXISTS (SELECT 1 FROM message_reads r JOIN odigo_push_devices d ON d.owner=r.owner_id
            WHERE d.device=odigo_message_push.device AND r.message_id=odigo_message_push.message)
        OR EXISTS (SELECT 1 FROM messages m WHERE m.id=odigo_message_push.message AND m.created_at<?))`);
    const enqueue = db.prepare(`INSERT INTO odigo_message_push(message,device,binding,due)
        SELECT ?, d.device, d.binding, ? FROM odigo_push_devices d
        JOIN sessions s ON s.token_hash=d.session WHERE d.owner=? AND s.last_used>=?`);
    const sent = db.prepare('UPDATE odigo_push_stats SET sent=sent+1, last_sent=? WHERE id=1');
    const failed = db.prepare('UPDATE odigo_push_stats SET failed=failed+1, invalid=invalid+?, last_error=? WHERE id=1');
    return {
        subscribe(owner, session, device, token, preview) {
            return transaction(() => {
                if (!token) {
                    unregister.run(device, session);
                    return { removed: true };
                }
                const previous = existing.get(device);
                const binding = previous?.owner === owner && previous?.token === token ? previous.binding : randomUUID();
                if (previous && previous.binding !== binding) remove.run(device, previous.binding);
                db.prepare('DELETE FROM odigo_push_devices WHERE token=? AND device<>?').run(token, device);
                db.prepare(`INSERT INTO odigo_push_devices VALUES (?,?,?,?,?,?,?) ON CONFLICT(device) DO UPDATE SET
                    session=excluded.session, updated=excluded.updated, preview=excluded.preview`)
                    .run(device, token, owner, session, binding, Date.now(), Number(Boolean(preview)));
                return { binding };
            });
        },
        enqueue(message, owner, now) {
            if (process.env.ODIGO_FIREBASE_CREDENTIALS) enqueue.run(message, now, owner, now - sessionIdle());
        },
        diagnostics() {
            const registrations = db.prepare(`SELECT COUNT(*) AS registered,
                COUNT(CASE WHEN a.disabled=0 AND s.last_used>=? THEN 1 END) AS valid
                FROM odigo_push_devices d JOIN accounts a ON a.id=d.owner JOIN sessions s ON s.token_hash=d.session`)
                .get(Date.now() - sessionIdle());
            const queue = db.prepare(`SELECT COUNT(*) AS pending,
                COUNT(CASE WHEN attempts>0 THEN 1 END) AS retrying FROM odigo_message_push`).get();
            return { configured: Boolean(process.env.ODIGO_FIREBASE_CREDENTIALS), ...registrations, ...queue,
                ...db.prepare('SELECT sent,failed,invalid,last_sent,last_error FROM odigo_push_stats WHERE id=1').get() };
        },
        async deliver(send = sendFirebaseMessage, signal) {
            const now = Date.now();
            const cutoff = now - sessionIdle();
            // Claim before I/O. Normally a single Passenger worker owns this queue;
            // the lease also prevents overlapping workers claiming the same row.
            const job = transaction(() => {
                expire.run(now, cutoff, now - 86_400_000);
                const item = next.get(now, cutoff);
                if (item) db.prepare('UPDATE odigo_message_push SET due=?, attempts=attempts+1 WHERE message=? AND device=?')
                    .run(now + 60_000, item.message, item.device);
                return item;
            });
            if (!job) return false;
            try {
                await send({
                    token: job.token,
                    data: { type: 'message', account: job.owner, peer: job.peer, binding: job.binding,
                        message: String(job.message), sender: job.sender, ...(job.preview ? {preview: job.preview} : {}) },
                    android: { priority: 'high', ttl: '3600s' },
                }, signal);
                complete.run(job.message, job.device, job.binding);
                sent.run(Date.now());
            } catch (error) {
                if (signal?.aborted) return true;
                failed.run(error.unregistered ? 1 : 0, error.unregistered ? 'Unregistered token'
                    : error.permanent ? 'Firebase rejected message' : 'Firebase temporarily unavailable');
                if (error.unregistered) remove.run(job.device, job.binding);
                else if (job.attempts >= 3 || error.permanent) complete.run(job.message, job.device, job.binding);
                else db.prepare('UPDATE odigo_message_push SET due=? WHERE message=? AND device=? AND binding=?')
                    .run(Date.now() + 5000 * 2 ** job.attempts, job.message, job.device, job.binding);
            }
            return true;
        },
    };
}

export function startMessagePush(queue) {
    if (!process.env.ODIGO_FIREBASE_CREDENTIALS) return async () => {};
    const controller = new AbortController();
    let running;
    const timer = setInterval(() => {
        if (!running) running = (async () => {
            for (let count = 0; count < 20 && !controller.signal.aborted; count++) {
                if (!await queue.deliver(undefined, controller.signal)) break;
            }
        })()
            .catch(error => console.error('Odigo message push queue:', error.code ?? error.name))
            .finally(() => { running = null; });
    }, 1000).unref();
    return async () => {
        clearInterval(timer);
        controller.abort();
        await running;
    };
}
