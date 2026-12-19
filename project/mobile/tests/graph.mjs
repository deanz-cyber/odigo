import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { post, register, startTestServer } from './server.mjs';

const server = await startTestServer();
let browser;
try {
    browser = await chromium.launch({ executablePath: process.env.ODIGO_CHROMIUM, args: ['--no-sandbox'] });
    for (const [name, status] of [['Mira','Odsutan'], ['Ivan','Van mreže'], ['Ana','Dostupan']]) {
        const peer = await register(server.base, name);
        await post(server.base, 'presence', { status, topic: name === 'Ana' ? 'Igre' : 'Muzika' }, peer.token);
        await post(server.base, 'sync', {}, peer.token);
    }
    for (const [tab, path, width, height] of [['Graph','/web/?desktop=1',712,548], ['Trending','/web/',1280,800], ['Trending','/mobile/',360,800]]) {
        const user = await register(server.base, tab + width);
        const page = await browser.newPage({ viewport: { width, height } });
        page.setDefaultTimeout(6000);
        await page.addInitScript(id => localStorage.setItem('odigo-discovery:' + id,
            JSON.stringify({ criteria: { status: 'Van mreže' } })), user.id);
        await page.goto(server.base + path);
        await page.getByLabel('Email').fill(user.email);
        await page.getByLabel('Password').fill('StudioTest-1234');
        const button = name => page.getByRole('button', { name, exact: true });
        await button('Sign In').click();
        await page.locator('.radar-face').waitFor();
        assert.equal(await page.getByLabel('Availability').count(), 0);
        await button('Search Filters').click();
        assert.equal(await page.locator('dialog select[aria-label=Status]').count(), 0);
        await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
        await button(tab).click();
        await page.getByLabel('Topic', { exact: true }).selectOption('Muzika');
        await button('GO').click();
        await page.locator('.radar-face.scanning').waitFor();
        await page.locator('.radar-person[aria-label="Mira"]').waitFor();
        assert.equal(await page.locator('.radar-person[aria-label="Ivan"],.radar-person[aria-label="Ana"]').count(), 0);
        if (path.startsWith('/web/')) {
            const beam = page.locator('.radar-face > .beam');
            const idle = tab === 'Graph' ? 'running, paused' : 'paused, paused';
            const state = () => beam.evaluate(el => getComputedStyle(el).animationPlayState);
            assert.equal(await state(), idle);
            await beam.evaluate(el => { el.initialAnimations = el.getAnimations().filter(a => a.animationName); });
            await button('GO').click();
            await page.locator('.radar-face.scanning').waitFor();
            assert.equal(await state(), 'paused, running');
            const angles = await beam.evaluate(async el => {
                const angles = [];
                for (let i = 0; i < 5; i++) {
                    await new Promise(resolve => setTimeout(resolve, 80));
                    angles.push(parseFloat(getComputedStyle(el).rotate));
                }
                return angles;
            });
            for (let i = 1; i < angles.length; i++) {
                const step = (angles[i] - angles[i - 1] + 360) % 360;
                assert.ok(step > 0 && step < 90, 'Smooth clockwise sweep: ' + angles);
            }
            await page.locator('.radar-face:not(.scanning)').waitFor();
            assert.equal(await state(), idle);
            assert.ok(await beam.evaluate(el => el.initialAnimations.length === 2 &&
                el.initialAnimations.every(a => el.getAnimations().includes(a))));
            await page.emulateMedia({ reducedMotion: 'reduce' });
            assert.equal(await beam.evaluate(el => getComputedStyle(el).animationName), 'none');
        }
        await page.close();
        console.log('PASS', tab);
    }
} finally {
    await browser?.close();
    await server.close();
}
