import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { randomUUID } from 'node:crypto';
import { open, readFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isIPv4 } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { filters, finderVisibility, topics } from './radar-filters.mjs';
import { mobileMoods, mobileIntentions } from './radar-mobile-options.mjs';
import { hasGalleryAvatar } from './radar-avatars.mjs';
import { hashPassword, normalizeEmail, rateKey, verifyPassword } from './radar-auth.mjs';
import { openRadarStore } from './radar-storage.mjs';
import { startAiWorker } from './operations/ai-queue-worker.mjs';
import { startMessagePush } from './operations/message-push.mjs';
import { serveAdmin } from './operations/admin.mjs';
import { callAction, callsEnabled } from './operations/livekit-calls.mjs';
import { pages, renderLanding, renderPage, sitemap, robots } from './operations/seo.mjs';

const loopback = '127.0.0.1';
const port = Number(process.env.RADAR_PORT ?? 18765);
const odigoFolder = process.env.ODIGO_FOLDER ?? 'C:\\tmp\\Odigo';
let database;
const store = () => database ??= openRadarStore();
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const staticFiles = {
    '/images/odigo-630.jpg': ['operations/odigo-630.jpg', 'image/jpeg'],
    '/images/odigo-1200.jpg': ['operations/odigo-1200.jpg', 'image/jpeg'],
    '/mobile/skins.css': ['mobile/dist/skins.css', 'text/css; charset=utf-8'],
    '/mobile/sunset.webp': ['mobile/dist/sunset.webp', 'image/webp'],
    '/android/': ['operations/android-download.html', 'text/html; charset=utf-8'],
    '/classic/': ['index.html', 'text/html; charset=utf-8'],
    '/robots.txt': ['operations/robots.txt', 'text/plain; charset=utf-8'],
    '/sitemap.xml': ['operations/sitemap.xml', 'application/xml; charset=utf-8'],
    '/': ['operations/landing.html', 'text/html; charset=utf-8'],
    '/web/odigo.webmanifest': ['operations/odigo.webmanifest', 'application/manifest+json'],
    '/web/': ['mobile/dist/index.html', 'text/html; charset=utf-8'],
    '/operations/studio.css': ['operations/studio.css', 'text/css; charset=utf-8'],
    '/operations/studio.js': ['operations/studio.js', 'text/javascript; charset=utf-8'],
    '/operations/web.css': ['operations/web.css', 'text/css; charset=utf-8'],

    '/admin/': ['operations/admin.html', 'text/html; charset=utf-8'],
    '/operations/landing.js': ['operations/landing.js', 'text/javascript; charset=utf-8'],
    '/operations/ai-panel.js': ['operations/ai-panel.js', 'text/javascript; charset=utf-8'],
    '/operations/bot-panel.js': ['operations/bot-panel.js', 'text/javascript; charset=utf-8'],
    '/operations/panel.js': ['operations/panel.js', 'text/javascript; charset=utf-8'],
    '/operations/site.css': ['operations/site.css', 'text/css; charset=utf-8'],
    '/mobile/': ['mobile/dist/index.html', 'text/html; charset=utf-8'],
    '/mobile/app.js': ['mobile/dist/app.js', 'text/javascript; charset=utf-8'],
    '/mobile/index.css': ['mobile/dist/index.css', 'text/css; charset=utf-8'],
    '/mobile/wordmark.png': ['mobile/dist/wordmark.png', 'image/png'],
    '/mobile/sprites.png': ['mobile/dist/sprites.png', 'image/png'],
    '/mobile/icon-192.png': ['mobile/dist/icon-192.png', 'image/png'],
    '/mobile/icon-512.png': ['mobile/dist/icon-512.png', 'image/png'],
    '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
    '/radar-realtime.mjs': ['radar-realtime.mjs', 'text/javascript; charset=utf-8'],
    '/radar-filters.mjs': ['radar-filters.mjs', 'text/javascript; charset=utf-8'],
    '/radar-avatars.mjs': ['radar-avatars.mjs', 'text/javascript; charset=utf-8'],
    '/radar-startup-sound.mjs': ['radar-startup-sound.mjs', 'text/javascript; charset=utf-8'],
    '/avatars/gallery.webp': ['assets/avatar-gallery.webp', 'image/webp'],
    '/avatars/galleries.webp': ['assets/avatar-galleries.webp', 'image/webp'],
    '/emoticons/heart.png': ['assets/emoticons/heart.png', 'image/png'],
    '/emoticons/smiling.png': ['assets/emoticons/smiling.png', 'image/png'],
    '/emoticons/winking.png': ['assets/emoticons/winking.png', 'image/png'],
    '/style.css': ['style.css', 'text/css; charset=utf-8'],
    '/steel.css': ['steel.css', 'text/css; charset=utf-8'],
    '/odigo-classic.css': ['odigo-classic.css', 'text/css; charset=utf-8'],
    '/avatars/odigo-galleries.png': ['assets/odigo-classic/GalleryAtlas.png', 'image/png'],
    '/favicon.ico': ['assets/favicon.ico', 'image/x-icon'],
};
const sounds = new Set(['GoRadar.wav', 'GoEnd.wav', 'MsgArrived.wav', 'Button.wav', 'WingOpen.wav', 'LoadClient.wav']);
const emoticons = new Set(['smiling.bmp', 'winking.bmp', 'heart.bmp']);
const radarSkin = new Set(['Go.bmp', 'IncomingMsgBlnk.bmp']);
const waitingSessions = new Set();
const canonicalPaths = new Set(['/android', '/classic', '/mobile', '/admin', '/web']);
const settings = () => store().operations.settings().values;
const mobileOptions = {
    mood: mobileMoods.map(([value]) => value),
    intention: mobileIntentions.map(([value]) => value),
};

function send(response, status, data) {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify(data));
}

const rememberedLoginMaxAge = 30 * 24 * 60 * 60;

function rememberedLoginCookie(request) {
    return request.headers.cookie?.match(/(?:^|;\s*)odigo_remember=([\w-]{43})(?:;|$)/)?.[1];
}

function setRememberedLogin(response, url, previous, owner) {
    store().forgetLogin(previous);
    if (!previous && !owner) return;
    const token = owner ? store().rememberLogin(owner, rememberedLoginMaxAge) : '';
    const secure = url.protocol === 'https:' ? '; Secure' : '';
    response.setHeader('Set-Cookie', `odigo_remember=${token}; Max-Age=${owner ? rememberedLoginMaxAge : 0}; Path=/api; HttpOnly; SameSite=Strict${secure}`);
}

function publicProfile({ id, name, mood, site, topic, status, gender, avatar_id = null, account_type = 'human', bot_attributes }) {
    const publicAttributes = bot_attributes ? JSON.parse(bot_attributes).filter(attribute => attribute.visibility === 'public') : [];
    return { id, name, mood, site, topic, status, gender, avatar_id, account_type, /* demo: account_type === 'bot', */ demo: false,
        ...(publicAttributes.length ? { attributes: publicAttributes } : {}) };
}

function readMessages(owner, before, peer) {
    const { rows, historyBefore } = store().messages(owner, before, peer);
    const messages = rows.map(message => {
        const { id, body: text, created_at } = message;
        const at = new Date(created_at).toISOString();
        return {
            id, text, at, from: message.sender_id, fromName: message.sender_name, fromAvatar: message.sender_avatar,
            to: message.recipient_id, toName: message.recipient_name,
            toAvatar: message.recipient_avatar,
        };
    });
    return { messages, historyBefore };
}

function validPeer(peer, owner) {
    return typeof peer === 'string' && peer !== owner && uuid.test(peer);
}

async function jsonBody(request, limit = 8192) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
        size += chunk.length;
        if (size > limit) throw new Error('Prevelik zahtev.');
        chunks.push(chunk);
    }
    const value = JSON.parse(Buffer.concat(chunks).toString());
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SyntaxError('Neispravan zahtev.');
    return value;
}

function clean(value, length) {
    return typeof value === 'string' ? value.trim().slice(0, length) : '';
}

async function waitForUpdate(response, token, owner, after) {
    if (waitingSessions.has(token)) return send(response, 409, { error: 'Osvežavanje je već pokrenuto.' });
    const cancellation = new AbortController();
    response.once('close', () => cancellation.abort());
    waitingSessions.add(token);
    try {
        const { pollSeconds, pollCheckMs } = settings();
        const deadline = Date.now() + pollSeconds * 1000;
        let revision = store().revision(owner);
        while (!cancellation.signal.aborted && revision === after && Date.now() < deadline) {
            await wait(Math.max(0, Math.min(pollCheckMs, deadline - Date.now())), undefined, { signal: cancellation.signal }).catch(() => {});
            if (!cancellation.signal.aborted) revision = store().revision(owner);
        }
        if (cancellation.signal.aborted) return;
        if (!store().getSession(token)) return send(response, 401, { error: 'Sesija je istekla. Prijavi se ponovo.' });
        return send(response, 200, { revision });
    } finally {
        waitingSessions.delete(token);
    }
}

async function handleRequest(request, response, publicOrigin) {
    const { localAddress: address, localPort, encrypted } = request.socket;
    const authority = publicOrigin?.host ?? `${address}:${localPort}`;
    const origin = publicOrigin?.origin ?? `${encrypted ? 'https' : 'http'}://${authority}`;
    if (request.headers.host?.toLowerCase() !== authority ||
        (request.headers.origin && request.headers.origin !== origin)) {
        send(response, 403, { error: 'Radar Chat nije dostupan na ovoj adresi.' });
        return;
    }
    if (publicOrigin && !encrypted && request.headers['x-forwarded-proto'] !== 'https') {
        send(response, 403, { error: 'Otvori Radar Chat preko HTTPS adrese.' });
        return;
    }
    const url = new URL(request.url, origin);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy',
        "default-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'; frame-ancestors " +
        (url.pathname === '/web/' && url.searchParams.get('embed') === '1' ? "'self'" : "'none'"));
    try {
        if (['GET', 'HEAD'].includes(request.method) && canonicalPaths.has(url.pathname)) {
            response.writeHead(308, { Location: url.pathname + '/' + url.search });
            return response.end();
        }
        if (url.pathname.startsWith('/api/') || ['/admin/', '/web/', '/mobile/', '/classic/'].includes(url.pathname)) {
            response.setHeader('X-Robots-Tag', 'noindex, nofollow');
        }
        if (['GET', 'HEAD'].includes(request.method)) {
            const canonicalOrigin = publicOrigin?.origin ?? origin;
            const pathname = url.pathname;
            if (Object.hasOwn(pages, pathname + '/')) {
                response.writeHead(308, { Location: pathname + '/' + url.search });
                return response.end();
            }
            let body, type = 'text/html; charset=utf-8';
            if (pathname === '/android/') body = renderLanding(await readFile(new URL('operations/android-download.html', import.meta.url), 'utf8'), settings(), canonicalOrigin, pathname);
            else if (pathname === '/') body = renderLanding(await readFile(new URL('operations/landing.html', import.meta.url), 'utf8'), settings(), canonicalOrigin);
            else if (pathname === '/web/' && !['desktop', 'embed', 'standalone'].some(key => url.searchParams.get(key) === '1')) {
                body = await readFile(new URL('operations/studio.html', import.meta.url), 'utf8');
            }
            else if (Object.hasOwn(pages, pathname)) body = renderPage(settings(), canonicalOrigin, pathname);
            else if (pathname === '/sitemap.xml') { body = sitemap(settings(), canonicalOrigin); type = 'application/xml; charset=utf-8'; }
            else if (pathname === '/robots.txt') { body = robots(canonicalOrigin); type = 'text/plain; charset=utf-8'; }
            if (body !== undefined) {
                response.writeHead(200, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-cache' });
                return response.end(request.method === 'HEAD' ? undefined : body);
            }
        }
        const entry = staticFiles[url.pathname];
        if (['GET', 'HEAD'].includes(request.method) && url.pathname === '/downloads/Odigo-Windows.zip') {
            const archive = await open(new URL('./release/Odigo-Windows.zip', import.meta.url), 'r').catch(error => {
                if (error.code === 'ENOENT') return null;
                throw error;
            });
            if (!archive) return send(response, 404, { error: 'Windows download not available.' });
            try {
                const info = await archive.stat();
                if (!info.isFile() || info.size === 0) return send(response, 404, { error: 'Windows download not available.' });
                response.writeHead(200, {
                    'Content-Type': 'application/zip',
                    'Content-Length': info.size,
                    'Content-Disposition': 'attachment; filename="Odigo-Windows.zip"',
                });
                if (request.method === 'HEAD') return response.end();
                await pipeline(archive.createReadStream({ autoClose: false }), response);
                return;
            } finally {
                await archive.close();
            }
        }
        if (request.method === 'GET' && url.pathname === '/api/backend-status') {
            response.setHeader('Cache-Control', 'no-store');
            return send(response, 200, { database: 'sqlite', connected: store().health() });
        }
        if (request.method === 'GET' && url.pathname === '/api/update-check') {
            const channel = url.searchParams.get('channel') ?? 'stable';
            const platform = url.searchParams.get('platform') ?? 'desktop';
            const architecture = url.searchParams.get('architecture') ?? 'x64';
            const currentVersion = url.searchParams.get('version');
            const accountId = url.searchParams.get('account_id');
            if (!currentVersion || !/^\d+\.\d+\.\d+$/.test(currentVersion)) {
                return send(response, 400, { error: 'Invalid or missing version parameter' });
            }
            if (!['stable', 'beta', 'dev'].includes(channel)) {
                return send(response, 400, { error: 'Invalid channel' });
            }
            if (!['desktop', 'android', 'web', 'server', 'api'].includes(platform)) {
                return send(response, 400, { error: 'Invalid platform' });
            }
            if (!['x64', 'arm64', 'universal', 'all'].includes(architecture)) {
                return send(response, 400, { error: 'Invalid architecture' });
            }
            const update = store().checkUpdate(channel, platform, architecture, currentVersion, accountId ?? null);
            response.setHeader('Cache-Control', 'no-store');
            return send(response, 200, update);
        }
        if (request.method === 'GET' && url.pathname === '/api/version') {
            const root = dirname(fileURLToPath(import.meta.url));
            const versions = JSON.parse(readFileSync(join(root, 'versions.json'), 'utf8'));
            response.setHeader('Cache-Control', 'no-store');
            return send(response, 200, versions);
        }
        if (['GET', 'HEAD'].includes(request.method) && entry && Object.hasOwn(staticFiles, url.pathname)) {
            const [file, type] = entry;
            let bytes = await readFile(new URL(file, import.meta.url));
            if (url.pathname === '/web/') {
                const html = bytes.toString('utf8').replace('<title>Odigo Mobile</title>', '<title>Odigo Web</title>')
                    .replace('</head>', '<link rel="manifest" href="/web/odigo.webmanifest"><link rel="stylesheet" href="/operations/web.css"></head>');
                bytes = Buffer.from(html);
            }
            if (type.startsWith('text/')) response.setHeader('Cache-Control', 'no-cache');
            response.writeHead(200, { 'Content-Type': type, 'Content-Length': bytes.length });
            response.end(request.method === 'HEAD' ? undefined : bytes);
            return;
        }
        const sound = url.pathname.slice('/sound/'.length);
        if (request.method === 'GET' && url.pathname.startsWith('/sound/') && sounds.has(sound)) {
            const bytes = await readFile(new URL(`audio/${sound}`, import.meta.url))
                .catch(() => readFile(path.join(odigoFolder, 'Sound', sound)));
            response.writeHead(200, { 'Content-Type': 'audio/wav' });
            response.end(bytes);
            return;
        }
        const emoticon = url.pathname.slice('/emoticons/'.length);
        if (request.method === 'GET' && url.pathname.startsWith('/emoticons/') && emoticons.has(emoticon)) {
            const bytes = await readFile(new URL(`assets/emoticons/${emoticon}`, import.meta.url))
                .catch(() => readFile(path.join(odigoFolder, 'Media', 'Basic', emoticon)));
            response.writeHead(200, { 'Content-Type': 'image/bmp' });
            response.end(bytes);
            return;
        }
        const skinFile = url.pathname.slice('/radar-skin/'.length);
        if (request.method === 'GET' && url.pathname.startsWith('/radar-skin/') && radarSkin.has(skinFile)) {
            const bytes = await readFile(new URL(`assets/radar-skin/${skinFile}`, import.meta.url))
                .catch(() => readFile(path.join(odigoFolder, 'Media', 'Basic', skinFile)));
            response.writeHead(200, { 'Content-Type': 'image/bmp' });
            response.end(bytes);
            return;
        }
        const classicAsset = url.pathname.slice('/odigo-classic/'.length);
        if (request.method === 'GET' && url.pathname.startsWith('/odigo-classic/')
            && /^[A-Za-z0-9_-]+\.png$/.test(classicAsset)) {
            const bytes = await readFile(new URL(`assets/odigo-classic/${classicAsset}`, import.meta.url));
            response.writeHead(200, { 'Content-Type': 'image/png' });
            response.end(bytes);
            return;
        }
        response.setHeader('Cache-Control', 'no-store');
        if (!url.pathname.startsWith('/api/')) return send(response, 404, { error: 'Page not found.' });
        if (request.method === 'GET' && url.pathname === '/api/site') {
            const { siteName, headline, intro, registration } = settings();
            return send(response, 200, { siteName, headline, intro, registration });
        }
        if (request.method === 'POST' && ['/api/login', '/api/register'].includes(url.pathname)) {
            const { email, password, name, gender = '', remember } = await jsonBody(request);
            const register = url.pathname === '/api/register';
            const config = settings();
            if (register && !config.registration) return send(response, 403, { error: 'Registration is closed.' });
            const address = normalizeEmail(email);
            const nickname = clean(name, 32);
            if (address.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(address) || typeof password !== 'string' ||
                !password || password.length > 128 || (register && password.length < config.passwordMinLength)) {
                return send(response, 400, { error: register ? `Enter a valid email and a password with at least ${config.passwordMinLength} characters.` : 'Enter your email and password.' });
            }
            if (register && !nickname) return send(response, 400, { error: 'Unesi nadimak.' });
            if (register && gender !== '' && !filters.gender[2].includes(gender)) {
                return send(response, 400, { error: 'Izaberi ponuđenu vrednost za pol.' });
            }
            const action = register ? 'register' : 'login';
            const sourceLimit = register ? config.registrationSourceLimit : config.loginSourceLimit;
            const accountLimit = register ? config.registrationAccountLimit : config.loginAccountLimit;
            const windowMs = config.authWindowSeconds * 1000;
            if (!store().countAttempt(rateKey(action, request.socket.remoteAddress ?? 'proxy'), sourceLimit, windowMs) ||
                !store().countAttempt(rateKey(action, address), accountLimit, windowMs)) {
                response.setHeader('Retry-After', String(config.authWindowSeconds));
                return send(response, 429, { error: 'Previše pokušaja. Pokušaj ponovo za nekoliko minuta.' });
            }
            if (register) {
                const passwordHash = await hashPassword(password);
                if (!settings().registration) return send(response, 403, { error: 'Registration is closed.' });
                const profile = store().register({ id: randomUUID(), email: address, name: nickname, gender, passwordHash });
                if (!profile) return send(response, 409, { error: 'Nalog sa ovom adresom već postoji.' });
                setRememberedLogin(response, url, rememberedLoginCookie(request));
                return send(response, 201, { ...profile, token: store().createSession(profile.id) });
            }
            const account = store().account(address);
            const { valid, upgrade } = await verifyPassword(password, account?.password_hash);
            const profile = valid ? store().profile(account.id) : null;
            if (!profile) return send(response, 401, { error: 'Email adresa ili lozinka nisu ispravne.' });
            if (upgrade) store().upgradePassword(account.id, account.password_hash, await hashPassword(password));
            if (!store().account(address)) return send(response, 401, { error: 'Incorrect email or password.' });
            setRememberedLogin(response, url, rememberedLoginCookie(request), remember === true ? profile.id : undefined);
            return send(response, 200, { ...profile, token: store().createSession(profile.id) });
        }
        if (request.method === 'POST' && url.pathname === '/api/mobile/calls/push') {
            if (!callsEnabled()) return send(response, 404, { error: 'Not found.' });
            const data = await jsonBody(request);
            if (!['status', 'decline'].includes(data.action)) return send(response, 400, { error: 'Invalid action.' });
            const current = store();
            const result = current.callPush.check(data);
            if (result?.declined) await deliverCallPush(current, publicOrigin, data.id);
            return send(response, result ? 200 : 404, result ?? { error: 'Call unavailable.' });
        }
        const key = request.headers.authorization?.replace(/^Bearer /, '');
        const impersonated = key?.startsWith('imp.');
        if (request.method === 'POST' && url.pathname === '/api/logout') {
            store().logout(key);
            if (!impersonated) setRememberedLogin(response, url, rememberedLoginCookie(request));
            return send(response, 200, { signedOut: true });
        }
        const session = store().getSession(key);
        if (request.method === 'POST' && url.pathname === '/api/session' && !session && !impersonated) {
            const cookie = rememberedLoginCookie(request);
            const remembered = store().rememberedAccount(cookie);
            const profile = remembered && store().profile(remembered.id);
            if (profile) return send(response, 200, { ...profile, token: store().createSession(profile.id) });
            setRememberedLogin(response, url, cookie);
            if (!key && url.searchParams.get('restore') === '1') return send(response, 200, null);
        }
        if (!session) return send(response, 401, { error: 'Sesija je istekla. Prijavi se ponovo.' });
        store().touchSession(key);
        if (request.method === 'POST' && url.pathname === '/api/mobile/push') {
            if (impersonated) return send(response, 403, { error: 'Push is unavailable for impersonated sessions.' });
            const { device, token, preview } = await jsonBody(request);
            if (typeof device !== 'string' || !uuid.test(device) ||
                (preview !== undefined && typeof preview !== 'boolean') ||
                (token !== null && (typeof token !== 'string' || !/^[\w:.-]{20,4096}$/.test(token)))) {
                return send(response, 400, { error: 'Invalid push device.' });
            }
            if (!store().getSession(key)) return send(response, 401, { error: 'Session expired.' });
            return send(response, 200, store().subscribePush(session.id, key, device, token, preview));
        }
        if (url.pathname.startsWith('/api/admin/')) {
            if (impersonated) return send(response, 403, { error: 'Administrator access required.' });
            return await serveAdmin({ request, response, url, operations: store().operations, actor: session.id,
                send, jsonBody, createImpersonationSession: id => store().createSession(id, true, session.id),
                changeTakeover: body => store().changeTakeover(session.id, key, body) });
        }
        if (request.method === 'POST' && url.pathname === '/api/session') {
            const profile = store().profile(session.id);
            if (!profile) return send(response, 401, { error: 'Prijavi se ponovo.' });
            return send(response, 200, { ...profile, token: key });
        }
        if (request.method === 'POST' && url.pathname === '/api/updates') {
            const { after } = await jsonBody(request);
            if (after !== null && (!Number.isSafeInteger(after) || after < 0)) {
                return send(response, 400, { error: 'Zahtev za osvežavanje nije ispravan.' });
            }
            // Keep the legacy last_seen field current for compatibility with older reads.
            store().touchPresence(session.id);
            return await waitForUpdate(response, key, session.id, after);
        }
        if (request.method === 'POST' && url.pathname === '/api/sync') {
            store().touchPresence(session.id);
            const snapshot = store().readSnapshot(() => ({
                ...readMessages(session.id),
                people: store().activePeople().map(publicProfile),
                archived: store().archived(session.id),
                unread: store().unread(session.id).map(row => ({
                    ...row,
                    name: row.name,
                })),
            }));
            return send(response, 200, snapshot);
        }
        if (request.method === 'POST' && url.pathname === '/api/history') {
            const { before, peer } = await jsonBody(request);
            if ((before !== undefined && (!Number.isSafeInteger(before) || before < 1)) ||
                (peer !== undefined && !validPeer(peer, session.id)) || (!before && !peer)) {
                return send(response, 400, { error: 'Istorija nije dostupna.' });
            }
            return send(response, 200, readMessages(session.id, before, peer));
        }
        if (request.method === 'POST' && url.pathname === '/api/read') {
            const { peer, through } = await jsonBody(request);
            if (!validPeer(peer, session.id) || !Number.isSafeInteger(through) || through < 1) {
                return send(response, 400, { error: 'Izaberi razgovor.' });
            }
            store().markRead(session.id, peer, through);
            return send(response, 200, { marked: true });
        }
        if (request.method === 'POST' && url.pathname === '/api/archive') {
            const { peer, archived } = await jsonBody(request);
            if (!validPeer(peer, session.id) || typeof archived !== 'boolean') {
                return send(response, 400, { error: 'Izaberi razgovor.' });
            }
            store().setArchived(session.id, peer, archived);
            return send(response, 200, { archived });
        }
        if (request.method === 'POST' && url.pathname === '/api/mobile/contacts') {
            const { peer, saved } = await jsonBody(request);
            if (peer !== undefined &&
                (typeof peer !== 'string' || !uuid.test(peer) || peer === session.id || typeof saved !== 'boolean' ||
                    !store().setContact(session.id, peer, saved))) {
                return send(response, 400, { error: 'Contact unavailable.' });
            }
            return send(response, 200, store().contacts(session.id).map(publicProfile));
        }
        if (request.method === 'POST' && url.pathname === '/api/mobile/groups') {
            const { action = 'list', id, name, peer, member } = await jsonBody(request);
            const title = typeof name === 'string' ? name.normalize('NFC').trim() : '';
            const uuidValue = value => typeof value === 'string' && uuid.test(value);
            if (!['list', 'create', 'rename', 'remove', 'membership'].includes(action) ||
                (['rename', 'remove', 'membership'].includes(action) && !uuidValue(id)) ||
                ((action === 'create' || action === 'rename') && (!title || title.length > 40)) ||
                (action === 'membership' && (!uuidValue(peer) || typeof member !== 'boolean'))) {
                return send(response, 400, { error: 'Invalid contact group request.' });
            }
            const change = action === 'list' ? undefined :
                { action, id: action === 'create' ? randomUUID() : id, name: title, peer, member };
            const rows = store().contactGroups(session.id, change);
            if (!rows) return send(response, 404, { error: 'Contact group or member unavailable.' });
            if (rows.conflict) return send(response, 409, { error: 'This group name already exists.' });
            const groups = new Map();
            for (const { id, name, peer_id } of rows) {
                if (!groups.has(id)) groups.set(id, { id, name, members: [] });
                if (peer_id) groups.get(id).members.push(peer_id);
            }
            return send(response, 200, [...groups.values()]);
        }
        if (request.method === 'POST' && ['/api/presence', '/api/mobile/presence'].includes(url.pathname)) {
            const data = await jsonBody(request);
            const updates = Object.fromEntries(Object.entries(filters)
                .filter(([key, [, , options]]) => options.includes(data[key]) ||
                    (data[key] === '' && !['site', 'mood', 'status'].includes(key)))
                .map(([key]) => [key, data[key]]));
            if (url.pathname === '/api/mobile/presence') {
                if (Object.values(finderVisibility).includes(data.visibility)) updates.visibility = data.visibility;
                for (const [field, values] of Object.entries(mobileOptions)) {
                    if (values.includes(data[field])) updates[field] = data[field];
                }
            }
            if (data.status === '') updates.status = 'Dostupan';
            if (topics.includes(data.topic)) updates.topic = data.topic;
            if (Object.hasOwn(data, 'avatar_id')) {
                if (data.avatar_id !== null && !hasGalleryAvatar(data.avatar_id)) {
                    return send(response, 400, { error: 'Izaberi avatar iz galerije.' });
                }
                updates.avatar_id = data.avatar_id;
            }
            const profile = store().updateProfile(session.id, updates);
            return send(response, 200, profile);
        }
        if (request.method === 'POST' && url.pathname === '/api/radar') {
            const data = await jsonBody(request);
            const requestedTopics = Array.isArray(data.topics) ? topics.filter(topic => data.topics.includes(topic)) : [];
            const criteria = Object.entries(filters).filter(([key, [, , options]]) =>
                options.includes(data[key]) || mobileOptions[key]?.includes(data[key]));
            const matches = store().activePeople().filter(person => person.id !== session.id &&
                (data.includeDemo !== false || person.account_type !== 'bot') &&
                (!requestedTopics.length || requestedTopics.includes(person.topic)) &&
                criteria.every(([key]) => person[key] === data[key]));
            return send(response, 200, matches.map(publicProfile));
        }
        if (request.method === 'POST' && url.pathname === '/api/mobile/calls') {
            if (!callsEnabled()) return send(response, 404, { error: 'Not found.' });
            const data = await jsonBody(request);
            const globalStatus = data.action === 'status' && data.peer === undefined;
            if (impersonated || !store().canUseCalls(session.id) || (!globalStatus &&
                (!validPeer(data.peer, session.id) || !store().canUseCalls(data.peer)))) {
                return send(response, 403, { error: 'Calls are unavailable for this contact.' });
            }
            const current = store();
            const result = await callAction(current, session.id, data);
            if (result.status < 300 && ['invite', 'accept', 'end'].includes(data.action)) {
                await deliverCallPush(current, publicOrigin, result.body.call?.id ?? data.id);
            }
            return send(response, result.status, result.body);
        }
        if (request.method === 'POST' && url.pathname === '/api/messages') {
            const data = await jsonBody(request);
            const config = settings();
            const text = typeof data.text === 'string' ? data.text.trim() : '';
            if (text.length > config.messageMaxLength || text.includes('\0')) {
                return send(response, 400, { error: `Enter at most ${config.messageMaxLength} characters.` });
            }
            if (!text || !validPeer(data.to, session.id)) {
                return send(response, 400, { error: 'Izaberi sagovornika i unesi poruku.' });
            }
            const requestId = data.requestId;
            if (requestId !== undefined && (typeof requestId !== 'string' || !uuid.test(requestId))) {
                return send(response, 400, { error: 'Zahtev za slanje poruke nije ispravan.' });
            }
            const status = store().sendMessage(session.id, data.to, text, requestId ?? null, impersonated ? key : null);
            if (status === 409) return send(response, 409, { error: 'Another administrator has taken over this conversation.' });
            if (status === 403) return send(response, 403, { error: 'This administrator session cannot take over the conversation.' });
            if (status !== true) {
                return send(response, 400, { error: 'Izabrani sagovornik više nije dostupan.' });
            }
            return send(response, 201, { accepted: true });
        }
        send(response, 404, { error: 'Stranica nije pronađena.' });
    } catch (error) {
        const invalid = error instanceof SyntaxError || error.message === 'Prevelik zahtev.';
        if (!invalid) console.error('Radar Chat request failed', error.code ?? error.name);
        if (!response.headersSent) send(response, invalid ? 400 : 503, {
            error: invalid ? 'Zahtev nije mogao da se obradi.' : 'Lokalna baza trenutno nije dostupna.',
        });
        else response.end();
    }
}

async function deliverCallPush(current, origin, callId) {
    try {
        await current.callPush.drain(origin, AbortSignal.timeout(3000), callId);
    } catch (error) {
        console.error('Call push queue:', error.code ?? error.name);
    }
}

export function createPublicServer(address) {
    const origin = new URL(address);
    if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/') {
        throw new Error('RADAR_PUBLIC_ORIGIN mora biti osnovna HTTPS adresa Radar Chata.');
    }
    database ??= openRadarStore(undefined, { requireExisting: true });
    const server = http.createServer((request, response) => handleRequest(request, response, origin));

    attachAiWorker(server, origin);

    return server;
}

function attachAiWorker(server, origin) {
    const current = store();
    const stopAi = startAiWorker(current.operations.aiMessaging);
    const stopPush = startMessagePush(current.push);
    const stopCallPush = startMessagePush({
        deliver: (_, signal) => current.callPush.deliver(origin, signal),
    });
    const stop = () => Promise.all([stopAi(), stopPush(), stopCallPush()]);
    const shutdown = () => {
        void stop();
        server.close();
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
    server.once('close', async () => {
        process.off('SIGTERM', shutdown);
        process.off('SIGINT', shutdown);
        await stop();
        if (database === current) {
            current.close();
            database = undefined;
        }
    });
}

export async function listen(requestedPort = port, address = loopback) {
    if (address !== loopback && (!isIPv4(address) || !/^(?:10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)/.test(address))) {
        throw new Error('RADAR_LAN_IP mora biti privatna IPv4 adresa ovog računara.');
    }
    const lan = address !== loopback;
    let server;
    if (lan) {
        const { RADAR_TLS_CERT, RADAR_TLS_KEY } = process.env;
        if (!RADAR_TLS_CERT || !RADAR_TLS_KEY) {
            throw new Error('Za prijavu preko lokalne mreže podesi HTTPS preko RADAR_TLS_CERT i RADAR_TLS_KEY.');
        }
        const [cert, key] = await Promise.all([readFile(RADAR_TLS_CERT), readFile(RADAR_TLS_KEY)]);
        server = https.createServer({ cert, key }, handleRequest);
    } else {
        server = http.createServer(handleRequest);
    }
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(requestedPort, address, () => {
            server.off('error', reject);
            resolve();
        });
    });
    attachAiWorker(server);
    return `${lan ? 'https' : 'http'}://${address}:${server.address().port}`;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
    console.log(`Radar Chat: ${await listen(port, process.env.RADAR_LAN_IP || loopback)}`);
}
