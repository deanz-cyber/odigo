import { chromium } from 'playwright';
import { register, post, startTestServer } from './server.mjs';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

const server = await startTestServer();
const browser = await chromium.launch({ executablePath: process.env.ODIGO_CHROMIUM, args: ['--no-sandbox'] });
try {
    const owner = await register(server.base, 'S1ma');
    await post(server.base,'presence',{avatar_id:10},owner.token);
    await mkdir('test-evidence',{recursive:true});
    const page = await browser.newPage({ viewport: {width:712,height:548} });
    await page.addInitScript(() => { window.odigoDesktop = { getVersion: async () => '9.8.7' }; });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const names = ['Echo','Lana','Milan','Orion','Iva','Nikola'];
    for (const [i,name] of names.entries()) {
        const p = await register(server.base,name);
        await post(server.base,'presence',{avatar_id:[9,7,10,11,4,12][i],status:i===2?'Odsutan':'Dostupan'},p.token);
        await post(server.base,'sync',{},p.token);
        if ([1,2,5].includes(i)) await post(server.base,'messages',{to:owner.id,text:i===1?'Hey! Are you on Radar?':i===2?'Brb, 5 min.':'Check this out!',requestId:randomUUID()},p.token);
    }
    await page.goto(server.base+'/web/?desktop=1');
    await page.getByRole('textbox',{name:'Email'}).fill(owner.email);
    await page.getByLabel('Password').fill('StudioTest-1234');
    await page.getByRole('button',{name:'Sign In',exact:true}).click();
    await page.locator('.radar-person').nth(5).waitFor();
    await page.getByText('Odigo v9.8.7', { exact: true }).waitFor();
    await page.locator('.activity-row').nth(8).waitFor();
    await page.evaluate(() => Promise.all([...document.querySelectorAll('.avatar')].map(el => {
        const img = new Image();
        img.src = getComputedStyle(el).backgroundImage.slice(5,-2);
        return img.decode();
    })));
    await page.screenshot({path:'test-evidence/desktop.png'});
    const nav = page.locator('.rail nav button');
    assert.deepEqual(await nav.allTextContents(), ['Graph','Search','Radar','Content','Friends']);
    for (const [width,height] of [[712,548],[900,600],[1280,850],[712,548]]) {
        await page.setViewportSize({width,height});
        assert.ok(await page.locator('.shell,.rail,.page,.activity').evaluateAll(els =>
            els.every(e=>e.scrollWidth<=e.clientWidth && e.scrollHeight<=e.clientHeight)), 'Overflow at '+width);
        for (const skin of ['ocean','liquid']) {
            await page.getByLabel('Desktop theme').selectOption(skin);
            await page.waitForSelector('html[data-odigo-theme="'+skin+'"]');
            const spacing = await page.locator('.activity section>div').evaluateAll(lists => lists.every(list => {
                const left = list.getBoundingClientRect().left;
                const rows = [...list.querySelectorAll('.activity-row')];
                return rows.length && list.scrollWidth <= list.clientWidth && rows.every(row => {
                    const avatar = row.querySelector('.avatar').getBoundingClientRect();
                    const end = row.lastElementChild.getBoundingClientRect().right;
                    return avatar.left-left >= 10 && left+list.clientWidth-end >= 10 &&
                        row.getBoundingClientRect().height-avatar.height >= 6;
                });
            }));
            assert.ok(spacing, 'Activity list padding at '+width+' in '+skin);
        }
        const box = await page.locator('.radar-face').boundingBox();
        assert.ok(Math.abs(box.width-box.height)<1);
    }
    await page.locator('.activity-row').first().click();
    await page.getByLabel('Type a message').fill('Desktop test');
    await page.getByLabel('Type a message').press('Enter');
    await page.getByText('Desktop test',{exact:true}).first().waitFor();
    await page.locator('dialog [aria-label=Close]').click();
    for (const [name,selector] of [['Graph','.page-trending'],['Content','.page-channels'],['Friends','.page-contacts'],['Search','.filter-dialog']]) {
        await nav.filter({hasText:name}).click();
        await page.locator(selector).waitFor();
    }
    await page.locator('dialog [aria-label=Close]').click();
    const next = page.getByLabel('Next results');
    if (await next.isEnabled()) {
        await next.click();
        await page.getByLabel('Previous results').click();
    }
    await page.locator('.go').click();
    await page.locator('.radar-person').first().waitFor();
    assert.equal(await page.getByLabel('Availability',{exact:true}).count(), 0);
    await page.locator('.radar-person').first().waitFor();
    await page.getByLabel('Desktop theme').selectOption('green');
    await page.getByLabel('Sound effects').click();
    assert.deepEqual(errors, []);
    console.log('PASS desktop layout, radar, chat, navigation, filters and controls');
} finally { await browser.close(); await server.close(); }
