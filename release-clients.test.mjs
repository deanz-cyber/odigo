import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plan } from './release-clients.mjs';
import { readFileSync } from 'node:fs';
const original = JSON.parse(readFileSync('project/versions.json'));
for (const target of ['desktop','android','all']) test(target,()=>{
    const {version,files,clients} = plan(target,'project');
    const next = JSON.parse(files['versions.json']);
    for (const platform of Object.keys(original)) {
        if (!clients.includes(platform)) assert.deepEqual(next[platform],original[platform]);
        else {
            const prefix = platform==='android'?'mobile/':'';
            assert.equal(next[platform].version,version);
            assert.ok(next[platform].build>original[platform].build);
            assert.equal(JSON.parse(files[prefix+'package-lock.json']).packages[''].version,version);
            assert.equal(JSON.parse(files[prefix+'package.json']).version,version);
        }
    }
    if (target!=='desktop') {
        const gradle = files['mobile/android/app/build.gradle'];
        assert.ok(gradle.includes('versionName "'+version+'"'));
        assert.ok(gradle.includes('versionCode '+next.android.build));
    }
});

import { check, keys, cert } from './release-check.mjs';
test('report every missing credential without revealing values',()=>{
    const report = check(['desktop','android'],{}).issues.join(' ');
    for (const key of [...keys,...cert]) assert.ok(report.includes(key));
    const desktop = check(['desktop'],{CSC_KEY_PASSWORD:'secret-value'}).issues.join(' ');
    assert.ok(!desktop.includes('secret-value') && !desktop.includes('ANDROID'));
    assert.ok(!check(['android'],{}).issues.join(' ').includes('CSC_LINK'));
});
