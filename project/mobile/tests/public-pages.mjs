import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {readdir, readFile} from 'node:fs/promises';
import {startTestServer} from './server.mjs';
const server = await startTestServer();
const browser = await chromium.launch({executablePath:process.env.ODIGO_CHROMIUM,args:['--no-sandbox']});
try {
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on('pageerror', e=>errors.push(e.message));
    const dist = new URL('../dist/', import.meta.url);
    const types = {html:/text\/html/, js:/javascript/, css:/text\/css/, png:/image\/png/, webp:/image\/webp/};
    for (const file of await readdir(dist, {recursive:true})) {
        const extension = file.split('.').pop();
        if (!types[extension]) continue;
        const url = file === 'index.html' ? '/mobile/' : '/mobile/'+file.replaceAll('\\','/');
        const response = await page.request.get(server.base+url);
        assert.equal(response.status(),200,url);
        assert.match(response.headers()['content-type'],types[extension],url);
        assert.deepEqual(await response.body(),await readFile(new URL(file.replaceAll('\\','/'),dist)),url);
    }
    for (const path of ['/features/','/faq/','/download/','/android/','/']) {
        assert.equal((await page.goto(server.base+path)).status(),200);
        for (const width of [320,390,768,1024,1440]) {
            await page.setViewportSize({width,height:860});
            for (const link of ['/features/','/faq/','/download/']) {
                assert.ok(await page.locator('header nav a[href="'+link+'"]').isVisible());
            }
            assert.equal(await page.locator('h1').count(),1);
            assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),path+width);
            if (process.env.QA_IMAGES && [390,1440].includes(width))
                await page.screenshot({path:'/tmp/'+path.replaceAll('/','')+width+'.png',fullPage:true});
        }
        if (path==='/faq/') {
            const input=page.getByRole('searchbox');
            const questions = page.locator('.answers summary');
            const completeFaq = await questions.allTextContents();
            assert.equal(completeFaq.length, 12);
            await input.fill('radar empty');
            assert.equal(await page.locator('details:visible').count(),1);
            await page.locator('summary:visible').click();
            assert.ok(await page.locator('details[open] p').isVisible());
            await input.fill('xyz321');
            assert.equal(await page.locator('details:visible').count(),0);
            await input.fill('');
            assert.deepEqual(await page.locator('.answers details:visible summary').allTextContents(), completeFaq);
        }
    }
    assert.equal(await page.locator('iframe').count(),0);
    await page.locator('.showroom').waitFor();
    await page.locator('.pitch .launch').click();
    await page.waitForURL(server.base+'/web/');
    const frame = page.frameLocator('#messenger iframe');
    await frame.locator('.preview').waitFor();
    const manifest = await page.request.get(await page.locator('link[rel=manifest]').evaluate(el=>el.href));
    assert.match(manifest.headers()['content-type'],/application\/manifest\+json/);
    const config = await manifest.json();
    assert.equal(config.start_url,'/web/?standalone=1');
    assert.equal(config.display,'standalone');
    for (const icon of config.icons) assert.ok((await page.request.get(server.base+icon.src)).ok());
    await page.evaluate(()=>{
        const event = new Event('beforeinstallprompt',{cancelable:true});
        event.prompt = async ()=>{ window.promptCount=(window.promptCount||0)+1; };
        window.dispatchEvent(event);
    });
    await page.locator('#install-web').click();
    assert.equal(await page.evaluate(()=>window.promptCount),1);
    await page.locator('#install-help').waitFor();
    const picker = frame.getByLabel('Theme',{exact:true});
    assert.equal(await picker.inputValue(),'liquid');
    assert.equal(await picker.locator('option').count(),10);
    const palettes = new Set();
    for (let index=0; index<10; index++) {
        await picker.selectOption({index});
        palettes.add(await frame.locator('.preview').evaluate(el=>getComputedStyle(el).backgroundImage));
    }
    assert.equal(palettes.size,10);
    for (const width of [320,390,768,1131,1440]) {
        await page.setViewportSize({width,height:860});
        await frame.locator('.preview').waitFor();
        assert.ok(await frame.locator('html').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Demo overflow '+width);
        const box=await frame.locator('.radar-face').boundingBox();
        assert.ok(box.width>200 && Math.abs(box.height-box.width)<2,'Round demo radar '+width);
    }
    await page.locator('[data-topic=Muzika]').click();
    await frame.getByLabel('Radar topic').locator('option:checked[value=Muzika]').waitFor({state:'attached'});
    assert.equal(await frame.locator('.radar-person, .beam').count(), 0);
    await page.locator('#expand-app').click();
    await page.getByRole('button',{name:'Exit full screen'}).click();
    await page.getByRole('button',{name:'Full screen',exact:true}).waitFor();
    await frame.locator('.go').click();
    await frame.getByText('Create an account',{exact:true}).click();
    await frame.getByLabel('Display name').fill('Odigo Test');
    await frame.getByLabel('Email').fill('landing@example.test');
    await frame.getByLabel('Password').fill('StudioTest-1234');
    await frame.getByRole('button',{name:'Create Account',exact:true}).click();
    await frame.locator('.shell .rail').waitFor();
    await frame.locator('.go').click();
    await frame.locator('.radar-face.scanning .beam').waitFor();
    await frame.locator('.beam').waitFor({state:'detached'});
    await frame.locator('.radar-face:not(.scanning)').waitFor();
    for (const action of ['inbox','filters','profile']) {
        await page.locator('[data-action='+action+']').click();
        await frame.locator('dialog[open]').waitFor();
        await frame.locator('dialog[open] [aria-label=Close]').first().click();
        await frame.locator('dialog[open]').waitFor({state:'hidden'});
    }
    console.log('PASS web topic scan and account shortcuts');
    await frame.getByLabel('Desktop theme',{exact:true}).selectOption('aurora');
    await page.setViewportSize({width:390,height:820});
    await frame.locator('.navigation').waitFor();
    await page.setViewportSize({width:1440,height:860});
    await frame.locator('.shell .rail').waitFor();
    assert.equal(await frame.getByLabel('Desktop theme',{exact:true}).inputValue(),'aurora');
    await page.reload();
    await frame.locator('.rail').waitFor();
    assert.equal(await frame.getByLabel('Desktop theme',{exact:true}).inputValue(),'aurora');
    console.log('PASS 10 skins, responsive embedded demo, registration, scan, resize and restore');
    await page.goto(server.base+'/classic/');
    await page.locator('#email').fill('landing@example.test');
    await page.locator('#password').fill('StudioTest-1234');
    await page.locator('#join-submit').click();
    await page.locator('#profile-button').click();
    const classicTheme = page.locator('#theme');
    assert.equal(await classicTheme.inputValue(),'steel');
    const classic = new Set();
    for (let i=0; i<10; i++) {
        await classicTheme.selectOption({index:i});
        classic.add(await page.locator('body').evaluate(el => getComputedStyle(el).backgroundImage));
    }
    assert.equal(classic.size,10);
    await page.reload();
    await page.locator('#workspace').waitFor();
    assert.equal(await classicTheme.inputValue(),'liquid');
    console.log('PASS full screen and Classic themes');
    assert.deepEqual(errors,[]);
    console.log('PASS public pages');
} finally { await browser.close(); await server.close(); }
