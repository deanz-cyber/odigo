import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plan, releaseOutput } from './release-clients.mjs';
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

import { mkdtempSync, mkdirSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
test('same-version releases have independent output directories', () => {
    const base = join('project', 'release', '2.0.4');
    assert.equal(releaseOutput('project', '2.0.4', 'android', false), join(base, 'android'));
    assert.equal(releaseOutput('project', '2.0.4', 'desktop', false), join(base, 'windows-signed'));
    assert.equal(releaseOutput('project', '2.0.4', 'desktop', true), join(base, 'windows-unsigned'));
    assert.equal(releaseOutput('project', '2.0.4', 'all', false), join(base, 'all'));
});

test('desktop follows completed Android release once without changing Android files',()=>{
    const dir = mkdtempSync(join(tmpdir(),'odigo-plan-'));
    try {
        const android = plan('android','project');
        for (const [path,value] of Object.entries(android.files)) {
            mkdirSync(dirname(join(dir,path)),{recursive:true});
            writeFileSync(join(dir,path),value);
        }
        for (const name of ['package.json','package-lock.json']) copyFileSync(join('project',name),join(dir,name));
        const desktop = plan('desktop',dir);
        assert.equal(desktop.version,android.version);
        assert.ok(!Object.keys(desktop.files).some(path=>path.startsWith('mobile/')));
        for (const [path,value] of Object.entries(desktop.files)) writeFileSync(join(dir,path),value);
        assert.notEqual(plan('desktop',dir).version,android.version);
    } finally { rmSync(dir,{recursive:true,force:true}); }
});
