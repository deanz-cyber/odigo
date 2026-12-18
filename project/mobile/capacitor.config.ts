import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CapacitorConfig } from '@capacitor/cli';

// The Android shell opens the same HTTPS origin as the existing SQLite API.
// Build with the deployed mobile URL to preserve same-origin authentication.
const configFile = resolve(__dirname, '..', 'clients.json');
const settings = JSON.parse(readFileSync(configFile, 'utf8'));
const embeddedWebAssets = process.env.ODIGO_ANDROID_EMBEDDED === '1';
const origin = new URL(process.env.ODIGO_SERVER_ORIGIN ?? settings.origin);
if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/') throw new Error('Invalid HTTPS origin.');
const url = new URL(process.env.ODIGO_MOBILE_URL ?? new URL('/mobile/', origin).href);
if (url.protocol !== 'https:' || url.pathname !== '/mobile/' || url.username || url.password || url.search || url.hash) {
    throw new Error('ODIGO_MOBILE_URL must be an HTTPS URL ending in /mobile/.');
}

const config: CapacitorConfig = {
    appId: 'place.run.odigo.mobile',
    appName: 'Odigo Mobile',
    webDir: embeddedWebAssets ? 'dist-android' : 'dist',
    ...(embeddedWebAssets ? {} : { server: { url: url.href, cleartext: false } }),
    plugins: { CapacitorHttp: { enabled: embeddedWebAssets } },
    android: { allowMixedContent: false, webContentsDebuggingEnabled: false, adjustMarginsForEdgeToEdge: 'auto' },
};
export default config;
