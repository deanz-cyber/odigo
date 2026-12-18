import { readFile } from 'node:fs/promises';
import { createSign } from 'node:crypto';

const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
export async function notifyAndroidRelease(release) {
    if (release.platform !== 'android' || release.channel !== 'beta' || release.rollout_percentage !== 100)
        return { status: 'skipped' };
    const path = process.env.ODIGO_FIREBASE_CREDENTIALS;
    if (!path) return { status: 'not_configured' };
    const key = JSON.parse(await readFile(path, 'utf8'));
    if (key.project_id !== 'odigo-7' || !key.client_email || !key.private_key)
        throw new Error('Invalid Odigo Firebase credentials');
    const now = Math.floor(Date.now() / 1000);
    const unsigned = encode({ alg: 'RS256', typ: 'JWT' }) + '.' + encode({
        iss: key.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600
    });
    const assertion = unsigned + '.' + createSign('RSA-SHA256').update(unsigned).sign(key.private_key, 'base64url');
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
        signal: AbortSignal.timeout(15000)
    });
    if (!tokenResponse.ok) throw new Error('Firebase OAuth failed: ' + tokenResponse.status);
    const { access_token } = await tokenResponse.json();
    const response = await fetch('https://fcm.googleapis.com/v1/projects/odigo-7/messages:send', {
        method: 'POST', headers: { Authorization: 'Bearer ' + access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: { topic: 'odigo_android_beta', data: { type: 'update', version: release.version }, android: { priority: 'normal', ttl: '86400s' } } }),
        signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error('Firebase send failed: ' + response.status);
    return { status: 'sent', message: (await response.json()).name };
}
