import { randomUUID } from 'node:crypto';

const calls = new Map();

export async function callAction(owner, { peer, action, id }) {
    const { LIVEKIT_URL: url, LIVEKIT_API_KEY: key, LIVEKIT_API_SECRET: secret } = process.env;
    if (process.env.ODIGO_DEV_CALLS !== '1' || !url?.startsWith('wss://') || !key || !secret) {
        return { status: 503, body: { error: 'LiveKit is not configured on the development server.' } };
    }
    const now = Date.now();
    for (const [account, call] of calls) {
        if (call.expires <= now) calls.delete(account);
    }
    let call = calls.get(owner);
    const reply = (status, body) => ({ status, body });
    const forPeer = call && [call.from, call.to].includes(peer);
    if (action === 'status') return reply(200, { call: forPeer ? call : null });
    if (action === 'invite') {
        if (call || calls.has(peer)) return reply(409, { error: 'A call is already in progress.' });
        call = { id: randomUUID(), from: owner, to: peer, state: 'ringing', expires: now + 45_000 };
        calls.set(owner, call);
        calls.set(peer, call);
        return reply(201, { call });
    }
    if (!forPeer || call.id !== id) return reply(409, { error: 'This call is no longer available.' });
    if (action === 'end') {
        calls.delete(call.from);
        calls.delete(call.to);
        return reply(200, { call: null });
    }
    if (action === 'accept' && call.to === owner && call.state === 'ringing') {
        call.state = 'accepted';
        call.expires = now + 3_600_000;
        return reply(200, { call });
    }
    if (action === 'join' && call.state === 'accepted') {
        const { AccessToken } = await import('livekit-server-sdk');
        const token = new AccessToken(key, secret, { identity: owner, ttl: '5m' });
        token.addGrant({ roomJoin: true, room: call.id, canSubscribe: true, canPublish: true, canPublishData: false });
        return reply(200, { url, token: await token.toJwt() });
    }
    return reply(400, { error: 'Invalid call action.' });
}
