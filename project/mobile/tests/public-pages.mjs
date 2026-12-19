import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {startTestServer} from './server.mjs';
const server = await startTestServer();
const browser = await chromium.launch({executablePath:process.env.ODIGO_CHROMIUM,args:['--no-sandbox']});
try {
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on('pageerror', e=>errors.push(e.message));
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
            await input.fill('radar empty');
            assert.equal(await page.locator('details:visible').count(),1);
            await page.locator('summary:visible').click();
            assert.ok(await page.locator('details[open] p').isVisible());
            await input.fill('xyz321');
            assert.equal(await page.locator('details:visible').count(),0);
            await input.fill('');
            assert.equal(await page.locator('details:visible').count(),13);
        }
    }
    assert.deepEqual(errors,[]);
    console.log('PASS public pages');
} finally { await browser.close(); await server.close(); }
