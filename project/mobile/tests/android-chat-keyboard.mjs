import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { post, register, startTestServer } from './server.mjs';

const server = await startTestServer();
let vite, browser;
try {
    process.env.ODIGO_ANDROID_LOCAL_API = server.base;
    vite = await createServer({ mode: 'android-dev', server: { port: 24730, strictPort: false, hmr: false } });
    await vite.listen();
    const own = await register(server.base, 'Keyboard Owner');
    const peer = await register(server.base, 'Keyboard Peer');
    for (let index = 1; index <= 24; index++) {
        assert.ok((await post(server.base, 'messages', { to: own.id, text: 'History message ' + index }, peer.token)).ok);
    }

    browser = await chromium.launch({ executablePath: process.env.ODIGO_CHROMIUM });
    const page = await browser.newPage({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(8000);
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.addInitScript(() => {
        window.androidBridge = {};
        const listeners = new Map();
        let nextId = 0;
        let viewport = { ime: false, bottom: 0 };
        window.setChatIme = value => {
            viewport = value;
            for (const listener of listeners.values()) listener(viewport);
        };
        window.Capacitor = {
            PluginHeaders: [{ name: 'OdigoInfo', methods: [
                { name: 'chatViewport', rtype: 'promise' },
                { name: 'addListener', rtype: 'callback' },
                { name: 'removeListener', rtype: 'promise' },
            ] }],
            nativePromise: async (_plugin, method, options) => {
                if (method === 'chatViewport') return viewport;
                if (method === 'removeListener') listeners.delete(options.callbackId);
                return {};
            },
            nativeCallback: (_plugin, _method, options, callback) => {
                const id = ++nextId;
                if (options.eventName === 'chatViewportChanged') listeners.set(id, callback);
                return Promise.resolve(id);
            },
        };
    });
    let call = null;
    await page.route('**/api/mobile/calls', async route => {
        const { action, mode } = route.request().postDataJSON();
        if (action === 'join') return route.abort(); // Exercise the real minimized UI, not remote media.
        if (action === 'invite') call = { id: mode, from: own.id, to: peer.id, mode, state: 'accepted',
            answered: Date.now(), person: { name: 'Keyboard Peer', avatar_id: null } };
        if (action === 'end') call = null;
        await route.fulfill({ json: { call, calls: [], modes: { voice: true, video: true } } });
    });
    await page.goto(vite.resolvedUrls.local[0]);
    await page.getByRole('textbox', { name: 'Email' }).fill(own.email);
    await page.getByLabel('Password').fill('StudioTest-1234');
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.getByRole('button', { name: /^Messages(,|$)/ }).click();
    await page.getByRole('dialog', { name: 'Messages' }).locator('button.person-row').filter({ hasText: 'Keyboard Peer' }).click();
    const chat = page.locator('dialog.conversation');
    const latest = chat.getByText('History message 24', { exact: true });
    await latest.waitFor().catch(async error => {
        throw new Error('Chat history did not open: ' + pageErrors.join('; ') + ' ' +
            (await page.locator('body').innerText()).slice(-500), { cause: error });
    });
    const input = chat.getByRole('textbox', { name: 'Type a message' });
    const send = chat.getByRole('button', { name: 'Send message' });
    const history = chat.locator('.message-history');
    await input.fill('Short message');
    const originalHistoryHeight = (await history.boundingBox()).height;

    async function fit(bottom) {
        await page.waitForFunction(expected => {
            const chat = document.querySelector('dialog.conversation');
            const field = chat.querySelector('textarea').getBoundingClientRect();
            const send = chat.querySelector('[type=submit]').getBoundingClientRect();
            const header = chat.querySelector('.dialog-title').getBoundingClientRect();
            const area = chat.querySelector('.message-history').getBoundingClientRect();
            return Math.abs(chat.getBoundingClientRect().bottom - expected) <= 1 &&
                header.top >= 0 && header.height > 0 && header.bottom <= field.top &&
                field.height > 0 && send.height > 0 && field.bottom <= expected && send.bottom <= expected &&
                expected - send.bottom <= 12 && area.bottom <= field.top && send.right <= innerWidth &&
                document.elementFromPoint(send.x + send.width / 2, send.y + send.height / 2)?.closest('button') ===
                    chat.querySelector('[type=submit]');
        }, bottom);
    }

    for (const [width, screen, bottom] of [[320, 720, 370], [360, 740, 326], [390, 800, 456],
        [412, 844, 294], [480, 900, 512], [780, 360, 165]]) {
        await page.setViewportSize({ width, height: screen });
        await page.evaluate(bottom => window.setChatIme({ ime: true, bottom }), bottom);
        await fit(bottom);
        assert.ok((await history.boundingBox()).height < originalHistoryHeight);
        const latestBox = await latest.boundingBox();
        const historyBox = await history.boundingBox();
        assert.ok(latestBox.y + latestBox.height <= historyBox.y + historyBox.height + 1);
        const shortHeight = (await input.boundingBox()).height;
        await input.fill('Multiple lines\n'.repeat(30));
        await fit(bottom);
        assert.ok((await input.boundingBox()).height > shortHeight);
        assert.ok(await input.evaluate(field => field.scrollHeight > field.clientHeight));
        await input.fill('Short message');
        if (bottom < 340) {
            const more = chat.getByRole('button', { name: 'Chat actions' });
            await more.click();
            await chat.getByRole('button', { name: 'Choose image' }).waitFor();
            await more.click();
        }
        await page.evaluate(() => window.setChatIme({ ime: false, bottom: 0 }));
        await page.waitForFunction(height => Math.abs(document.querySelector('dialog.conversation')
            .getBoundingClientRect().bottom - height) <= 1, screen);
    }

    await page.setViewportSize({ width: 390, height: 800 });
    await history.evaluate(list => { list.scrollTop = 0; });
    await page.waitForFunction(() => document.querySelector('.message-history').scrollTop === 0);
    await page.evaluate(() => window.setChatIme({ ime: true, bottom: 400 }));
    await fit(400);
    assert.equal(await history.evaluate(list => list.scrollTop), 0, 'Do not jump while reading older messages');
    await page.setViewportSize({ width: 390, height: 370 });
    await fit(370); // WebView already resized: do not subtract the native inset a second time.
    await page.setViewportSize({ width: 390, height: 800 });
    await page.evaluate(() => window.setChatIme({ ime: false, bottom: 0 }));
    await send.waitFor();

    for (const mode of ['voice', 'video']) {
        await chat.getByRole('button', { name: new RegExp(mode + ' call', 'i') }).click();
        await page.getByRole('button', { name: 'Minimize call' }).click();
        await page.locator('.odigo-call-minimized').waitFor({ state: 'attached' });
        await input.focus();
        await page.evaluate(() => window.setChatIme({ ime: true, bottom: 295 }));
        await fit(295);
        await page.evaluate(() => window.setChatIme({ ime: false, bottom: 0 }));
        call = null;
        await page.locator('.odigo-call').waitFor({ state: 'detached' });
    }
    console.log('Android chat geometry: five portrait widths, landscape, IME resize cycles, multiline, history and minimized voice/video.');
} finally {
    await browser?.close();
    await vite?.close();
    await server.close();
}
