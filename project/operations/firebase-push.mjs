import { readFile } from 'node:fs/promises';
import { createSign } from 'node:crypto';

const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
export async function notifyAndroidRelease(release) {
    if (release.platform !== 'android' || release.channel !== 'beta' || release.rollout_percentage !== 100)
        return { status: 'skipped' };
    if (!process.env.ODIGO_FIREBASE_CREDENTIALS) return { status: 'not_configured' };
    return sendFirebaseMessage({ topic: 'odigo_android_beta', data: { type: 'update', version: release.version },
        android: { priority: 'normal', ttl: '86400s' } });
}

let cachedToken;
async function firebaseToken(path, signal) {
    if (cachedToken?.path === path && cachedToken.expires > Date.now()) return cachedToken.token;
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
        signal
    });
    if (!tokenResponse.ok) throw new Error('Firebase OAuth failed: ' + tokenResponse.status);
    const { access_token, expires_in } = await tokenResponse.json();
    if (!access_token) throw new Error('Firebase OAuth returned no access token');
    cachedToken = { path, token: access_token, expires: Date.now() + Math.max(0, expires_in - 60) * 1000 };
    return access_token;
}

export async function sendFirebaseMessage(message, stop) {
    const signal = AbortSignal.any([AbortSignal.timeout(15000), ...(stop ? [stop] : [])]);
    const accessToken = await firebaseToken(process.env.ODIGO_FIREBASE_CREDENTIALS, signal);
    const response = await fetch('https://fcm.googleapis.com/v1/projects/odigo-7/messages:send', {
        method: 'POST', headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message }), signal
    });
    if (!response.ok) {
        if (response.status === 401) cachedToken = undefined;
        const body = await response.json().catch(() => null);
        const unregistered = body?.error?.details?.some(detail => detail.errorCode === 'UNREGISTERED') === true;
        throw Object.assign(new Error('Firebase send failed: ' + response.status), {
            unregistered, permanent: response.status === 400 || response.status === 403,
        });
    }
    return { status: 'sent', message: (await response.json()).name };
}
