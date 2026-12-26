import { sendFirebaseMessage } from './firebase-push.mjs';
import { callsEnabled } from './livekit-calls.mjs';

export function openCallPush(db, transaction, sessionIdle) {
    const enqueue = db.prepare(`INSERT OR IGNORE INTO odigo_call_push(call_id, device, binding, event, due)
        SELECT ?, d.device, d.binding, ?, ? FROM odigo_push_devices d JOIN sessions s ON s.token_hash=d.session
        WHERE d.owner=? AND s.last_used>=?`);
    const next = db.prepare(`SELECT q.*, d.token, d.owner, c.expires, c.state FROM odigo_call_push q
        JOIN odigo_push_devices d ON d.device=q.device AND d.binding=q.binding
        JOIN sessions s ON s.token_hash=d.session JOIN accounts a ON a.id=d.owner AND a.disabled=0
        JOIN odigo_calls c ON c.id=q.call_id WHERE q.due<=? AND s.last_used>=?
        AND (q.event='stop' OR (c.state='ringing' AND c.expires>?))
        AND (? IS NULL OR q.call_id=?) ORDER BY q.due LIMIT 1`);
    const purge = db.prepare(`DELETE FROM odigo_call_push WHERE due<? OR (due<=? AND attempts>=3)
        OR (event='ring' AND call_id IN (SELECT id FROM odigo_calls WHERE state<>'ringing' OR expires<=?))`);
    const remove = db.prepare('DELETE FROM odigo_call_push WHERE call_id=? AND device=? AND event=? AND binding=?');
    const delay = db.prepare('UPDATE odigo_call_push SET due=?, attempts=attempts+1 WHERE call_id=? AND device=? AND event=? AND binding=?');
    const valid = db.prepare(`SELECT c.id, c.mode, c.expires, c.state, d.owner FROM odigo_calls c
        JOIN odigo_push_devices d ON d.owner=c."to" JOIN sessions s ON s.token_hash=d.session
        JOIN accounts recipient ON recipient.id=d.owner AND recipient.disabled=0 AND recipient.account_type='human'
        JOIN accounts caller ON caller.id=c."from" AND caller.disabled=0 AND caller.account_type='human'
        WHERE c.id=? AND d.binding=? AND d.device=? AND s.last_used>=? AND c.state='ringing' AND c.expires>?`);
    const decline = db.prepare("UPDATE odigo_calls SET state='declined', ended=? WHERE id=?");
    function dispatch(id, owner, event, now) {
        if (process.env.ODIGO_FIREBASE_CREDENTIALS) enqueue.run(id, event, now, owner, now - sessionIdle());
    }
    return {
        dispatch,
        check({ id, device, binding, action }) {
            if (![id, device, binding].every(value => typeof value === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(value))) return null;
            return transaction(() => {
                const now = Date.now();
                const call = valid.get(id, binding, device, now - sessionIdle(), now);
                if (!call) return null;
                if (action === 'decline') {
                    decline.run(now, id);
                    dispatch(id, call.owner, 'stop', now);
                    return { declined: true };
                }
                return { expires: call.expires, mode: call.mode, remaining: call.expires - now };
            });
        },
        async drain(origin, signal, callId = null) {
            while (!signal.aborted && await this.deliver(origin, signal, callId)) {
                // Each delivery claims a different due row until the deadline.
            }
        },
        async deliver(origin, signal, callId = null) {
            if (signal.aborted || !callsEnabled() || !process.env.ODIGO_FIREBASE_CREDENTIALS || origin?.protocol !== 'https:') return false;
            const now = Date.now();
            const job = transaction(() => {
                purge.run(now - 180_000, now, now);
                const row = next.get(now, now - sessionIdle(), now, callId, callId);
                if (row) delay.run(now + 20_000, row.call_id, row.device, row.event, row.binding);
                return row;
            });
            if (!job) return false;
            try {
                const ttl = job.event === 'ring' ? Math.max(0, Math.floor((job.expires - Date.now()) / 1000)) : 30;
                await sendFirebaseMessage({ token: job.token, android: { priority: 'high', ttl: `${ttl}s` },
                    data: { type: 'call', event: job.event, id: job.call_id, account: job.owner, binding: job.binding,
                        origin: origin.origin } }, signal);
                remove.run(job.call_id, job.device, job.event, job.binding);
            } catch (error) {
                if (!signal.aborted && (error.permanent || job.attempts >= 2)) {
                    remove.run(job.call_id, job.device, job.event, job.binding);
                }
            }
            return true;
        },
    };
}
