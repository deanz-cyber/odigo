import { openRadarStore } from '../radar-storage.mjs';

const origin = new URL(process.env.RADAR_PUBLIC_ORIGIN);
if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/') {
    throw new Error('RADAR_PUBLIC_ORIGIN must be the public HTTPS origin.');
}

const store = openRadarStore(undefined, { requireExisting: true });
try {
    store.calls.sweep();
    await store.callPush.drain(origin, AbortSignal.timeout(40_000));
} finally {
    store.close();
}
