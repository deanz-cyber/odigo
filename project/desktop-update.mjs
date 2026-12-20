import { compareVersions } from './version.mjs';

export async function availableDesktopUpdate(origin, installed, request = fetch) {
    const endpoint = new URL('/api/update-check', origin);
    endpoint.search = new URLSearchParams({ platform:'desktop', architecture:'x64', channel:'stable', version:installed });
    const response = await request(endpoint, { redirect:'error', cache:'no-store', signal:AbortSignal.timeout(10000) });
    if (!response.ok) return null;
    const data = await response.json();
    if (data?.updateAvailable !== true || typeof data.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(data.version)
        || compareVersions(data.version, installed) <= 0 || !Array.isArray(data.packages)) return null;
    const zip = data.packages.find(p => p?.url === new URL('/downloads/Odigo-Windows.zip', origin).href
        && ['all','x64'].includes(p.architecture) && /^[a-f0-9]{128}$/i.test(p.sha512) && p.size > 0);
    return zip ? data.version : null;
}
