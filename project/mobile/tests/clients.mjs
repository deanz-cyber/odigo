import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startTestServer, register, post } from './server.mjs';

const server = await startTestServer();
let browser;
async function enter(path, user, peer, width) {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    page.setDefaultTimeout(12000);
    await page.goto(server.base + path);
    await page.getByLabel('Email').fill(user.email);
    await page.getByLabel('Password').fill('StudioTest-1234');
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.getByRole('heading', { name: 'Discover', exact: true }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (width > 820) assert.ok(await page.locator('.shell').evaluate(node => node.clientWidth > 800));
    await page.getByRole('button', { name: 'Contacts', exact: true }).first().click();
    await page.getByRole('region', { name: 'Friends' }).getByRole('button', { name: new RegExp(peer.name) }).click();
    await page.getByLabel('Type a message').waitFor();
    return page;
}

async function exchange(sender, receiver, text) {
    await sender.getByLabel('Type a message').fill(text);
    await sender.getByRole('button', { name: 'Send message' }).click();
    await receiver.getByText(text, { exact: true }).first().waitFor();
}

try {
    browser = await chromium.launch({ executablePath: process.env.ODIGO_CHROMIUM });
    const alice = await register(server.base, 'Alice');
    const bob = await register(server.base, 'Bob');
    for (const [user, peer] of [[alice, bob], [bob, alice]]) {
        const result = await post(server.base, 'mobile/contacts', { peer: peer.id, saved: true }, user.token);
        assert.equal(result.status, 200);
    }
    const web = await enter('/web/', alice, bob, 1280);
    const mobile = await enter('/mobile/', bob, alice, 390);
    await exchange(web, mobile, 'Hello from Web');
    await exchange(mobile, web, 'Reply from Mobile');
    await web.setViewportSize({ width: 360, height: 800 });
    assert.ok(await web.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    console.log('PASS Web ↔ Mobile, contacts, chat, 1280 / 390 / 360 px');
} finally {
    await browser?.close();
    await server.close();
}
