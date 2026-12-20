import { chromium } from 'playwright';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { startTestServer, register } from './server.mjs';
const server = await startTestServer();
const browser = await chromium.launch({executablePath:process.env.ODIGO_CHROMIUM,args:['--no-sandbox']});
try {
    const owner = await register(server.base,'Release Admin');
    const db = new DatabaseSync(server.database);
    db.prepare("INSERT INTO odigo_admin_roles(account_id,role) VALUES (?, 'admin')").run(owner.id);
    db.close();
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror',console.error);
    page.on('dialog', dialog=>dialog.accept());
    await page.addInitScript(token=>sessionStorage.setItem('odigo-admin-session',token),owner.token);
    const url = 'https://odigo.run.place/downloads/Odigo-Windows.zip';
    const bytes = Buffer.from('test');
    await page.route(server.base+new URL(url).pathname,route=>route.fulfill({body:bytes,headers:{'Access-Control-Allow-Origin':'*'}}));
    await page.goto(server.base+'/admin/');
    const click = name=>page.getByRole('button',{name,exact:true}).click();
    await click('Releases');
    const release = {platform:'desktop',architecture:'x64',channel:'stable',version:'3.2.1'};
    async function upload(sha512) {
        const pkg = {url,architecture:'x64',size:bytes.length,filename:'Odigo-Windows.zip',sha512};
        const picker = page.waitForEvent('filechooser');
        await click('Import release JSON');
        await (await picker).setFiles({name:'desktop.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({release,package:pkg}))});
    }
    await upload('a'.repeat(128));
    await page.getByText(/Hosted file differs/).waitFor();
    await upload(createHash('sha512').update(bytes).digest('hex'));
    await click('Edit');
    await click('Save');
    await page.locator('dialog').waitFor({state:'detached'});
    await click('Publish');
    await click('Withdraw');
    await page.getByRole('cell',{name:'withdrawn',exact:true}).waitFor();
} finally { await browser.close(); await server.close(); }
