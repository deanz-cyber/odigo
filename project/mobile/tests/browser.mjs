import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { post, register, startTestServer } from './server.mjs';

const server = await startTestServer();
const out = process.env.ODIGO_SCREENSHOTS ?? 'test-evidence';
await mkdir(out, { recursive: true });
const executablePath = process.env.ODIGO_CHROMIUM;
let browser;
const errors = [];
const password = 'StudioTest-1234';
const results = [];

async function signIn(page, account, path = '/mobile/', remember = false) {
    await page.goto(server.base + path);
    await page.getByRole('textbox', { name: 'Email' }).fill(account.email);
    await page.getByLabel('Password').fill(password);
    if (remember) await page.getByRole('checkbox', { name: 'Remember me' }).check();
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.getByRole('heading', { name: 'Discover', exact: true }).waitFor();
}
async function shot(page, name) {
    await page.screenshot({ path: join(out, name + '.png'), animations: 'disabled' });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, name);
}
const filenames = ['Button', 'WingOpen', 'GoRadar', 'GoEnd', 'MsgArrived'];
const hashes = Object.fromEntries(await Promise.all(filenames.map(async name => [
    createHash('sha256').update(await readFile(new URL(`../../audio/${name}.wav`, import.meta.url))).digest('hex'), name,
])));
assert.equal(Object.keys(hashes).length, filenames.length);

async function observeAudio(page) {
    await page.addInitScript(({ hashes }) => {
        localStorage.setItem('odigo-mobile-demo', 'off');
        window.odigoTestAudio = [];
        const names = new WeakMap();
        const decode = AudioContext.prototype.decodeAudioData;
        AudioContext.prototype.decodeAudioData = async function (bytes) {
            const sha = await crypto.subtle.digest('SHA-256', bytes);
            const hex = Array.from(new Uint8Array(sha), b => b.toString(16).padStart(2, '0')).join('');
            const buffer = await decode.call(this, bytes);
            names.set(buffer, hashes[hex]);
            return buffer;
        };
        const start = AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start = function (...args) {
            start.apply(this, args);
            window.odigoTestAudio.push({ name: names.get(this.buffer), state: this.context.state });
        };
    }, { hashes });
}
async function soundStarted(page, name) {
    await page.waitForFunction(clip => window.odigoTestAudio.some(item => item.name === clip && item.state === 'running'), name);
}
function watch(page) {
    page.on('pageerror', err => errors.push(err.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('response', response => {
        if (response.url().startsWith(server.base) && response.status() >= 400) errors.push(response.status() + ' ' + response.url());
    });
}
try {
    browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
    const downloads = await browser.newPage();
    watch(downloads);
    await downloads.goto(server.base + '/android/');
    for (const width of [320, 390, 600, 768, 1280]) {
        await downloads.setViewportSize({ width, height: 850 });
        assert.ok(await downloads.locator('header nav').isVisible(), 'Navigation at ' + width);
        assert.ok(await downloads.locator('.android-qr svg').isVisible(), 'QR at ' + width);
        assert.ok(await downloads.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Overflow at ' + width);
    }
    await downloads.close();
    results.push('Android navigation and QR fit phone, tablet and desktop widths');
    const own = await register(server.base, 'Studio Owner');
    const peers = [];
    const names = ['Alex', 'Mira', 'Marko', 'Jelena', 'Luka', 'Nina', 'Sara', 'Petar', 'Owen', 'Tamara', 'Una', 'Vera', 'Zoran'];
    for (const [index, name] of names.entries()) {
        const peer = await register(server.base, name);
        await post(server.base, 'presence', { avatar_id: name === 'Owen' ? null : 13 + index, status: index === 1 ? 'Vraćam se odmah' :
            index === 2 ? 'Na sastanku' : index === 3 ? 'Odsutan' : 'Dostupan',
            topic: index === 0 ? 'Muzika' : index < 9 ? 'Druženje' : 'Igre', age: '25–34', mood: 'Sluša muziku',
            site: name === 'Owen' ? 'radio.example' : 'retro.example' }, peer.token);
        await post(server.base, 'sync', {}, peer.token);
        if (index < 4) await post(server.base, 'mobile/contacts', { peer: peer.id, saved: true }, own.token);
        peers.push(peer);
    }
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    watch(page);
    await observeAudio(page);
    await signIn(page, own);
    assert.ok(await page.locator('.presence').evaluate(bar => {
        bar.classList.add('native-presence');
        try {
            const buttons = [...bar.querySelectorAll('button')];
            return buttons.length === 4 && getComputedStyle(bar).borderWidth === '0px' &&
                buttons.every(button => getComputedStyle(button).borderWidth === '0px' &&
                    button.querySelector('.legacy-sprite').getBoundingClientRect().width > 0 &&
                    getComputedStyle(button.lastElementChild).display === 'none');
        } finally { bar.classList.remove('native-presence'); }
    }));
    results.push('Android presence styling keeps icons visible without frames or text labels');
    const navigation = page.getByRole('navigation', { name: 'Main navigation' });
    assert.equal(await navigation.getByRole('button').count(), 4);
    assert.equal(await navigation.getByRole('button', { name: 'Radar', exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Alex', exact: true }).waitFor();
    await page.getByRole('button', { name: 'GO', exact: true }).click();
    await page.getByRole('button', { name: 'Alex', exact: true }).waitFor();
    await soundStarted(page, 'Button');
    await soundStarted(page, 'GoRadar');
    await soundStarted(page, 'GoEnd');
    const meeting = page.getByRole('button', { name: 'Marko', exact: true });
    await meeting.locator('.radar-status').waitFor();
    assert.equal(await meeting.getAttribute('aria-description'), 'In a Meeting');
    assert.equal(await meeting.locator('.radar-status').evaluate(badge => getComputedStyle(badge).backgroundPositionX), '-105px');
    assert.equal(await (await page.request.get(server.base + '/odigo-classic/RadarStatus.png')).status(), 200);
    await post(server.base, 'mobile/presence', { status: 'Odsutan' }, peers[2].token);
    await page.waitForFunction(() => {
        const marker = document.querySelector('.radar-person[aria-label="Marko"]');
        return marker?.getAttribute('aria-description') === 'Away' &&
            getComputedStyle(marker.querySelector('.radar-status')).backgroundPositionX === '-70px';
    });
    await shot(page, '390-radar');
    assert.equal(await page.locator('.radar-person').count(), 12);
    await page.getByRole('button', { name: 'Next results' }).click();
    await page.getByRole('button', { name: 'Zoran', exact: true }).locator('.radar-name').getByText('Zoran', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Previous results' }).click();
    await page.getByRole('button', { name: 'Alex', exact: true }).click();
    const chat = page.getByRole('dialog', { name: 'Alex', exact: true });
    await chat.locator('.chat-title-avatar .avatar').waitFor();
    const draft = chat.getByRole('textbox', { name: 'Type a message' });
    const initialHeight = (await draft.boundingBox()).height;
    assert.ok(initialHeight >= 64);
    await draft.fill('First line');
    await draft.press('Enter');
    await draft.press('End');
    assert.equal(await draft.inputValue(), 'First line\n');
    await draft.fill(Array.from({ length: 20 }, (_, index) => `Line ${index + 1}`).join('\n'));
    assert.ok((await draft.boundingBox()).height > initialHeight);
    assert.ok(await draft.evaluate(input => input.scrollHeight > input.clientHeight));
    await draft.fill('Draft stays here');
    assert.equal((await draft.boundingBox()).height, initialHeight);
    await page.setViewportSize({ width: 390, height: 320 });
    await page.waitForFunction(() => {
        const input = document.querySelector('.conversation .direct-input textarea');
        const send = document.querySelector('.conversation .direct-input button');
        return [input, send].every(el => {
            const rect = el?.getBoundingClientRect();
            return rect && rect.top >= 0 && rect.bottom <= window.visualViewport.height + 1 && rect.right <= innerWidth + 1;
        });
    });
    for (const width of [320, 360, 390]) {
        await page.setViewportSize({ width, height: 320 });
        await page.waitForFunction(() => {
            const toolbar = document.querySelector('.conversation .direct-actions');
            return toolbar && toolbar.scrollWidth <= toolbar.clientWidth + 1 &&
                [...toolbar.children].every(el => {
                    const r = el.getBoundingClientRect();
                    return r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight;
                });
        });
    }
    await shot(page, '390-chat-keyboard-sized');
    await page.setViewportSize({ width: 390, height: 844 });
    await chat.getByRole('button', { name: 'Details', exact: true }).click();
    const details = page.getByRole('dialog', { name: 'Details Card', exact: true });
    await details.waitFor();
    await details.getByText('Listening to music', { exact: true }).waitFor();
    await details.getByText('Music', { exact: true }).waitFor();
    await shot(page, '390-details');
    await details.getByRole('button', { name: 'Close', exact: true }).click();
    assert.equal(await draft.inputValue(), 'Draft stays here');
    await chat.getByRole('button', { name: 'Close', exact: true }).click();
    results.push('390×844: Radar opens chat directly, Details preserves the draft');

    await page.getByRole('button', { name: 'Contacts', exact: true }).first().click();
    await page.getByRole('heading', { name: /Friends \(4\)/ }).waitFor();
    await shot(page, '390-contacts');
    await page.getByRole('region', { name: 'Friends', exact: true }).getByRole('button', { name: /^Alex/ }).click();
    await chat.getByRole('textbox', { name: 'Type a message' }).waitFor();
    await chat.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('button', { name: 'Add contact', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: /Nina/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Add contact', exact: true }).click();
    await page.getByRole('button', { name: 'Remove contact' }).waitFor();
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('heading', { name: /Friends \(5\)/ }).waitFor();
    results.push('390×844: Contact List and persistence of an added contact');
    await page.getByRole('button', { name: 'Groups', exact: true }).click();
    await page.getByRole('button', { name: 'Create group' }).click();
    await page.getByRole('textbox', { name: 'Group name' }).fill('Studio');
    await page.getByRole('button', { name: 'Save Group', exact: true }).click();
    await page.getByText('Studio (0)', { exact: true }).click();
    await page.getByRole('button', { name: 'Edit Studio', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Alex', exact: true }).click();
    await page.waitForFunction(() => Array.from(document.querySelectorAll('dialog label')).some(
        label => label.textContent.trim() === 'Alex' && label.querySelector('input')?.checked));
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByText('Studio (1)', { exact: true }).waitFor();
    await shot(page, '390-contact-groups');
    await page.getByRole('button', { name: 'Edit Studio', exact: true }).click();
    await page.getByRole('textbox', { name: 'Group name' }).fill('Studio Team');
    await page.getByRole('button', { name: 'Save Group', exact: true }).click();
    await page.getByText('Studio Team (1)', { exact: true }).waitFor();
    results.push('390×844: create, organize and rename a contact group');

    await page.getByRole('button', { name: 'Discover', exact: true }).click();
    await page.getByRole('button', { name: 'GO', exact: true }).click();
    await page.getByRole('button', { name: 'Alex', exact: true }).waitFor();
    await shot(page, '390-discover');
    const filters = page.getByRole('button', { name: 'Search Filters', exact: true });
    assert.equal(await filters.count(), 1);
    await page.locator('.topbar').getByRole('button', { name: 'Search Filters', exact: true }).click();
    await soundStarted(page, 'WingOpen');
    assert.equal(await page.getByRole('dialog').getByLabel('Community', { exact: true }).count(), 0);
    await shot(page, '390-filters');
    await page.getByRole('checkbox', { name: 'Music', exact: true }).check();
    await page.getByRole('checkbox', { name: 'Games', exact: true }).check();
    await page.getByRole('dialog').getByRole('button', { name: 'GO' }).click();
    await page.getByRole('button', { name: 'Alex', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Jelena', exact: true }).waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Mood: Indifferent' }).click();
    await page.getByRole('button', { name: 'Happy', exact: true }).click();
    await page.getByRole('button', { name: 'Mood: Happy', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Discovery visibility: Visible' }).click();
    await page.getByRole('button', { name: 'Hidden', exact: true }).click();
    await page.getByRole('button', { name: 'Discovery visibility: Hidden' }).waitFor();
    results.push('390×844: Friends Finder filtering and presence updates');

    const peerPage = await browser.newPage({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true });
    watch(peerPage);
    await observeAudio(peerPage);
    await signIn(peerPage, peers[0]);
    await peerPage.getByRole('button', { name: 'Profile and preferences' }).click();
    await soundStarted(peerPage, 'Button');
    await peerPage.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('button', { name: 'Alex', exact: true }).click();
    await chat.getByRole('textbox', { name: 'Type a message' }).waitFor();
    await page.getByRole('button', { name: 'Communication Center' }).click();
    await page.getByRole('textbox', { name: 'Message' }).fill('Hi! Are you in the music channel now?');
    await shot(page, '390-compose-message');
    await page.getByRole('button', { name: 'Link', exact: true }).click();
    await page.getByLabel('URL', { exact: true }).fill('https://example.test/');
    await shot(page, '390-compose-link');
    await page.getByRole('button', { name: 'Send Link' }).click();
    await peerPage.getByRole('button', { name: 'Messages, 1 unread' }).waitFor({ timeout: 16000 });
    await peerPage.getByRole('button', { name: 'Messages, 1 unread' }).click();
    await peerPage.getByRole('button', { name: /^Studio Owner/ }).click();
    await peerPage.getByRole('link', { name: 'https://example.test/' }).waitFor();
    await soundStarted(peerPage, 'MsgArrived');
    await peerPage.getByRole('textbox', { name: 'Type a message' }).fill('Direct reply');
    await peerPage.getByRole('button', { name: 'Smile', exact: true }).click();
    await peerPage.getByRole('button', { name: 'Send message' }).click();
    await peerPage.getByText(/Direct reply/).waitFor();
    await peerPage.locator('.message-history').getByRole('img', { name: 'Smile', exact: true }).waitFor({ timeout: 8000 });
    await shot(peerPage, '360-conversation');
    await peerPage.getByRole('button', { name: 'Close', exact: true }).click();
    await peerPage.getByRole('button', { name: 'Messages', exact: true }).waitFor();
    await peerPage.getByRole('button', { name: 'Channels', exact: true }).click();
    await peerPage.getByRole('heading', { name: 'Content Channels' }).waitFor();
    await peerPage.getByRole('button', { name: /Social 8 online/ }).waitFor();
    await shot(peerPage, '360-channels');
    await peerPage.getByRole('button', { name: 'Trending', exact: true }).click();
    await peerPage.getByRole('heading', { name: "What's Hot Now" }).waitFor();
    await peerPage.getByRole('button', { name: /Social 8 online/ }).waitFor();
    await shot(peerPage, '360-trending');
    await peerPage.getByRole('button', { name: 'Discover', exact: true }).click();
    await shot(peerPage, '360-radar');
    await peerPage.setViewportSize({ width: 844, height: 390 });
    await shot(peerPage, '844-landscape-radar');
    assert.equal((await peerPage.locator('.shell').boundingBox()).width, 844);
    assert.ok((await peerPage.locator('.radar-face').boundingBox()).width >= 280);
    await peerPage.setViewportSize({ width: 360, height: 800 });
    results.push('390×844 and 360×800: Modern Communication Center, URL delivery, unread/read, Channels and Trending');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('button', { name: /^Messages(,|$)/ }).click();
    await page.getByRole('button', { name: 'Archive Alex' }).click();
    await page.getByRole('button', { name: 'Archive (1)' }).click();
    await page.getByRole('button', { name: 'Restore Alex' }).click();
    await page.getByRole('button', { name: 'Archive (0)' }).waitFor();
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('button', { name: 'Profile and preferences' }).click();
    await page.getByRole('button', { name: 'Choose Avatar' }).click();
    await page.getByRole('combobox', { name: 'Avatar gallery' }).selectOption('0');
    await page.getByRole('button', { name: 'Avatar 2', exact: true }).click();
    await page.getByRole('button', { name: 'Edit Profile' }).click();
    await page.getByRole('combobox', { name: 'My Topic' }).selectOption('Internet');
    await page.getByRole('button', { name: 'Save Profile' }).click();
    await page.getByRole('button', { name: 'Choose Avatar' }).waitFor();
    const stored = await (await post(server.base, 'session', {}, own.token)).json();
    assert.equal(stored.avatar_id, 14);
    assert.equal(stored.topic, 'Internet');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    const soundToggle = page.getByRole('button', { name: 'Sound effects' });
    await soundToggle.click();
    assert.equal(await soundToggle.getAttribute('aria-pressed'), 'false');
    const count = await page.evaluate(() => window.odigoTestAudio.length);
    await page.getByRole('button', { name: 'Discover', exact: true }).click();
    await page.getByRole('button', { name: 'GO', exact: true }).click();
    await page.getByRole('button', { name: 'GO', exact: true }).waitFor();
    await page.waitForFunction(() => !document.querySelector('.radar-face').classList.contains('scanning'));
    assert.equal(await page.evaluate(() => window.odigoTestAudio.length), count);
    results.push('Original WAV files decoded and started in a running AudioContext: ' + filenames.join(', '));
    results.push('Direct reply and emoticon, Archive/Restore, avatar and profile persistence, mute');
    await page.getByRole('button', { name: 'Profile and preferences' }).click();
    await page.getByRole('combobox', { name: 'Mobile theme' }).selectOption('green');
    await page.reload();
    await page.getByRole('heading', { name: 'Discover', exact: true }).waitFor();
    assert.equal(await page.locator('html').getAttribute('data-odigo-theme'), 'green');
    await page.getByRole('button', { name: 'Discover', exact: true }).click();
    await page.locator('.subtitle').getByText('Music, Games', { exact: true }).waitFor();
    results.push('Mobile theme and Friends Finder settings survive reload');
    const directMessage = 'Message history persists after reloading the client.';
    assert.equal((await post(server.base, 'messages', { to: 'demo-1', text: directMessage }, own.token)).status, 400);
    const direct = await post(server.base, 'messages', { to: peers[0].id, text: directMessage }, own.token);
    assert.equal(direct.ok, true);
    await page.getByRole('button', { name: /^Messages(,|$)/ }).click();
    await page.getByRole('button', { name: /^Alex/ }).click();
    await page.getByText(directMessage, { exact: true }).waitFor();
    results.push('Existing direct-message history is accessible and legacy demo targets are rejected');
    const desktop = await browser.newPage({ viewport: { width: 1024, height: 840 } });
    watch(desktop);
    await observeAudio(desktop);
    await signIn(desktop, peers[1], '/web/?standalone=1');
    await desktop.locator('.topbar').getByRole('button', { name: 'Search Filters', exact: true }).click();
    await desktop.getByRole('dialog', { name: 'Search Filters' }).waitFor();
    await desktop.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    const marker = desktop.getByRole('button', { name: 'Owen', exact: true });
    await marker.locator('.radar-name').getByText('Owen', { exact: true }).waitFor();
    assert.equal(await desktop.locator('.radar-person').count(), 12);
    await marker.locator('.radar-portrait').waitFor({ state: 'hidden' });
    await marker.hover();
    await marker.locator('.radar-portrait').waitFor();
    await desktop.mouse.move(8, 8);
    await marker.locator('.radar-portrait').waitFor({ state: 'hidden' });
    await desktop.keyboard.press('Tab');
    await marker.focus();
    await marker.locator('.radar-portrait').waitFor();
    await desktop.setViewportSize({ width: 1280, height: 610 });
    const controls = await desktop.locator('.go-line').boundingBox();
    assert.ok(controls.y + controls.height <= 610, 'Radar controls fit in a short desktop viewport');
    await shot(desktop, '1280-short-desktop');
    await desktop.setViewportSize({ width: 360, height: 400 });
    await shot(desktop, '360-compact-web');
    await desktop.close();
    results.push('Names below radar figures, default avatar on hover and keyboard focus, chat avatar on touch');

    for (const theme of ['steel', 'odigo-classic']) {
        const classic = await browser.newPage();
        await classic.addInitScript(value => localStorage.setItem('radar-theme', value), theme);
        await classic.goto(server.base + '/classic/');
        await classic.locator('#email').fill(peers[2].email);
        await classic.locator('#password').fill(password);
        await classic.locator('#join-submit').click();
        await classic.locator('#workspace').waitFor();
        assert.equal(await classic.locator('html').getAttribute('data-theme'), theme);
        const filter = classic.locator('.finder-tools #filter-toggle');
        const filterBox = await filter.boundingBox();
        const soundBox = await classic.locator('#sound').boundingBox();
        assert.ok(filterBox && soundBox && filterBox.x + filterBox.width <= soundBox.x);
        await filter.click();
        await classic.locator('#filter-panel').waitFor();
        await classic.keyboard.press('Escape');
        await classic.locator('#filter-panel').waitFor({ state: 'hidden' });
        assert.equal(await classic.locator('#quick-status option').count(), 6);
        await classic.setViewportSize({ width: 320, height: 568 });
        await filter.click();
        const panel = await classic.locator('#filter-panel').boundingBox();
        assert.ok(panel.x >= 0 && panel.x + panel.width <= 320);
        assert.ok(panel.y >= 0 && panel.y + panel.height <= 568);
        await classic.locator('#close-filters').click();
        await classic.locator('#filter-panel').waitFor({ state: 'hidden' });
        await classic.close();
    }
    results.push('Desktop and classic filters are in the toolbar; classic offers all six statuses');

    const login = await browser.newPage();
    await signIn(login, own);
    const unchecked = await browser.newPage({ storageState: await login.context().storageState() });
    await unchecked.goto(server.base + '/web/?standalone=1');
    await unchecked.getByRole('heading', { name: 'Sign In', exact: true }).waitFor();
    await unchecked.close();
    await login.close();
    const optIn = await browser.newPage();
    await signIn(optIn, own, '/mobile/', true);
    const state = await optIn.context().storageState();
    const remembered = state.cookies.find(cookie => cookie.name === 'odigo_remember');
    assert.ok(remembered?.httpOnly && remembered.expires > Date.now() / 1000);
    await optIn.close();

    const reopened = await browser.newPage({ storageState: state });
    await reopened.goto(server.base + '/web/?standalone=1');
    await reopened.getByRole('heading', { name: 'Discover', exact: true }).waitFor();
    await reopened.goto(server.base + '/classic/');
    await reopened.locator('#workspace').waitFor();
    await reopened.locator('#profile-button').click();
    const logout = reopened.waitForResponse(response => response.url() === server.base + '/api/logout');
    await reopened.locator('#logout').click();
    assert.equal((await logout).status(), 200);
    await reopened.locator('#join-submit').waitFor();
    await reopened.goto(server.base + '/mobile/');
    await reopened.getByRole('heading', { name: 'Sign In', exact: true }).waitFor();
    await reopened.close();
    const revoked = await browser.newPage({ storageState: state });
    await revoked.goto(server.base + '/web/?standalone=1');
    await revoked.getByRole('heading', { name: 'Sign In', exact: true }).waitFor();
    await revoked.close();
    results.push('Remember me survives a browser restart across mobile, desktop and classic only when selected; logout clears it');
    assert.deepEqual(errors, []);
    for (const result of results) console.log('PASS ' + result);
    console.log('PASS no browser errors, failed resource requests, or horizontal overflow in captured states');
} finally {
    await browser?.close();
    await server.close();
}
