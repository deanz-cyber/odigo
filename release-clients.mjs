import {check,keys,cert} from './release-check.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const read = file => readFileSync(file,'utf8');
const json = data => JSON.stringify(data,null,2)+'\n';
const gradle = 'mobile/android/app/build.gradle';

export function plan(target, dir, date = new Date()) {
    if (!['desktop','android','all'].includes(target)) throw Error('Expected desktop, android or all');
    const source = file => read(join(dir,file));
    const metadata = JSON.parse(source('versions.json'));
    const android = source(gradle);
    const code = Number(android.match(/versionCode\s+(\d+)/)?.[1]);
    const versions = [metadata.desktop.version, metadata.android.version, JSON.parse(source('package.json')).version,
        JSON.parse(source('mobile/package.json')).version, android.match(/versionName\s+"([\d.]+)"/)?.[1]];
    if (!versions.every(v=>/^\d+\.\d+\.\d+$/.test(v)) || !Number.isSafeInteger(code)) throw Error('Invalid version metadata');
    const parts = versions.map(v=>v.split('.').map(Number)).sort((a,b)=>b[0]-a[0]||b[1]-a[1]||b[2]-a[2])[0];
    // A separate desktop build can finish the same release as Android.
    const latest = parts.join('.');
    const followAndroid = target === 'desktop' && versions[1] === latest &&
        versions[3] === latest && versions[4] === latest &&
        versions[0] !== latest && versions[2] !== latest;
    if (!followAndroid) parts[2]++;
    const version = parts.join('.');
    const files = {};
    const clients = target === 'all' ? ['desktop','android'] : [target];
    for (const client of clients) {
        const mobile = client === 'android';
        const build = Math.max(metadata[client].build, mobile ? code : 0)+1;
        if (!Number.isSafeInteger(build) || build>2100000000) throw Error('Invalid build number');
        Object.assign(metadata[client],{version,build,channel:mobile?'beta':'stable',buildDate:date.toISOString()});
        for (const name of ['package.json','package-lock.json']) {
            const file = (mobile?'mobile/':'')+name;
            const data = JSON.parse(source(file));
            data.version = version;
            if (name.includes('lock')) data.packages[''].version = version;
            files[file] = json(data);
        }
        if (mobile) files[gradle] = android.replace(/versionCode\s+\d+/, 'versionCode '+build)
            .replace(/versionName\s+"[\d.]+"/, 'versionName "'+version+'"');
    }
    files['versions.json'] = json(metadata);
    return {clients,version,files};
}

export function releaseOutput(project, version, target, unsigned) {
    const folder = target === 'desktop' ? (unsigned ? 'windows-unsigned' : 'windows-signed') : target;
    return join(project, 'release', version, folder);
}

function main([target,mode]) {
    const project = join(root,'project');
    const {clients,version,files} = plan(target,project);
    console.log('Release:',clients.join(' + '),version);
    if (mode === '--dry-run') return;
    const unsigned = target === 'desktop' && mode === '--unsigned';
    if (unsigned) console.warn('UNSIGNED Windows package. No published manifest or version changes.');
    if (!unsigned && mode && mode !== '--ci' && mode !== '--check') throw Error('Unknown argument');
    if (process.platform !== 'win32') throw Error('Run on Windows');
    const desktop = clients.includes('desktop'), android = clients.includes('android');
    const env = {...process.env};
    const {issues,fingerprint} = unsigned ? {issues:[]} : check(clients);
    if (fingerprint) console.log('Android SHA-256:',fingerprint);
    if (issues.length) throw Error(issues.join('\n'));
    if (mode === '--check') {
        console.log('Osnovna konfiguracija je prisutna. Potpisi paketa proveravaju se pri izradi.');
        return;
    }
    for (const key of [...keys,...cert,'ODIGO_ANDROID_EMBEDDED','ODIGO_ANDROID_DISTRIBUTION']) delete env[key];
    const signing = names => Object.fromEntries(names.map(k=>[k,process.env[k]]));
    if (unsigned) {
        for (const name of Object.keys(env)) if (/^(WIN_)?CSC_/i.test(name)) delete env[name];
        env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
    }
    const out = releaseOutput(project, version, target, unsigned);
    if (existsSync(out)) throw Error('Already exists: '+out);
    const temp = mkdtempSync(join(tmpdir(),'odg-'));
    const stage = join(temp,'project'), mobile = join(stage,'mobile');
    const run = (cwd,command,extra={}) => execFileSync('cmd.exe',['/d','/c',command],{cwd,env:{...env,...extra},stdio:'inherit'});
    const ci = 'npm ci --include=dev --no-audit --no-fund';
    const dist = join(temp,'output');
    const originals = new Map(Object.keys(files).map(f=>[f,read(join(project,f))]));
    function record(platform,filename,path) {
        const bytes = readFileSync(join(dist,filename));
        const architecture = platform==='desktop'?'x64':'universal';
        const release = {version,platform,architecture,channel:platform==='desktop'?'stable':'beta'};
        const pkg = {architecture,filename,url:'https://odigo.run.place/'+path+'/'+filename,
            size:bytes.length,sha512:createHash('sha512').update(bytes).digest('hex')};
        writeFileSync(join(dist,platform+'.json'),json({release,package:pkg}));
    }
    try {
        mkdirSync(dist);
        const tracked = execFileSync('git',['ls-files','-z','--','project'],{cwd:root,encoding:'utf8',maxBuffer:16777216});
        for (const path of tracked.split('\0').filter(Boolean)) {
            mkdirSync(dirname(join(temp,path)),{recursive:true});
            copyFileSync(join(root,path),join(temp,path));
        }
        for (const [file,value] of Object.entries(files)) writeFileSync(join(stage,file),value);
        run(mobile,ci);
        if (desktop) {
            run(mobile,'npm run build');
            run(stage,ci);
            run(stage,'npm run dist',unsigned ? {} : signing(cert));
            const installers = readdirSync(join(stage,'release')).filter(name=>/\.exe$/i.test(name));
            if (installers.length !== 1) throw Error('Expected one Windows installer');
            const installer = join(stage,'release',installers[0]);
            const filename = unsigned ? 'Odigo-Windows-UNSIGNED.zip' : 'Odigo-Windows.zip';
            execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
                "$ErrorActionPreference='Stop'; if ((Get-AuthenticodeSignature -LiteralPath $env:INSTALLER).Status.ToString() -ne $env:EXPECTED_STATUS) { throw 'Invalid Windows signature' }; Compress-Archive -LiteralPath $env:INSTALLER -DestinationPath $env:ARCHIVE"],
                {stdio:'inherit',env:{...env,INSTALLER:installer,EXPECTED_STATUS:unsigned?'NotSigned':'Valid',ARCHIVE:join(dist,filename)}});
            if (unsigned) {
                const hash = createHash('sha512').update(readFileSync(join(dist,filename))).digest('hex');
                writeFileSync(join(dist,filename+'.sha512'),hash+'  '+filename+'\n');
            } else record('desktop',filename,'downloads');
        }
        if (android) {
            const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT || join(env.LOCALAPPDATA,'Android','Sdk');
            const tools = join(sdk,'build-tools');
            const latest = readdirSync(tools).filter(v=>/^\d+\.\d+\.\d+$/.test(v) && existsSync(join(tools,v,'apksigner.bat')))
                .sort((a,b)=>a.localeCompare(b,'en',{numeric:true})).pop();
            if (!latest) throw Error('Android SDK build-tools missing');
            const embedded = {ODIGO_ANDROID_EMBEDDED:'1',ANDROID_HOME:sdk,ANDROID_SDK_ROOT:sdk};
            run(mobile,'npm run build',embedded);
            run(mobile,'npm run android:sync',embedded);
            const dir = join(mobile,'android');
            run(dir,'gradlew.bat --no-daemon :app:assembleRelease',{...embedded,...signing(keys),ODIGO_ANDROID_DISTRIBUTION:'1'});
            const filename = 'app-odigo.apk';
            copyFileSync(join(dir,'app/build/outputs/apk/release/app-release.apk'),join(dist,filename));
            const report = execFileSync('cmd.exe',['/d','/c','apksigner.bat verify --verbose --print-certs app-odigo.apk'],
                {cwd:dist,encoding:'utf8',env:{...env,[Object.keys(env).find(k=>k.toUpperCase()==='PATH')]:join(tools,latest)+';'+process.env.PATH}});
            if (!report.toLowerCase().includes('signer #1 certificate sha-256 digest: '+fingerprint))
                throw Error('APK signer does not match the selected keystore.');
            record('android',filename,'android');
        }
        for (const [file,value] of originals) if (read(join(project,file))!==value) throw Error('Changed during build: '+file);
        mkdirSync(dirname(out),{recursive:true});
        mkdirSync(out);
        try {
            for (const name of readdirSync(dist)) copyFileSync(join(dist,name),join(out,name));
            if (!unsigned) for (const [file,value] of Object.entries(files)) writeFileSync(join(project,file),value);
        } catch (error) {
            if (!unsigned) for (const [file,value] of originals) writeFileSync(join(project,file),value);
            rmSync(out,{recursive:true,force:true});
            throw error;
        }
        if (unsigned) return console.log('UNSIGNED ZIP and SHA-512:',out);
        console.log('Verified packages and draft manifests:',out,'Review and commit version files before the next release.');
    } finally { rmSync(temp,{recursive:true,force:true,maxRetries:4}); }
}
if (resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
    try { main(process.argv.slice(2)); }
    catch (error) {
        console.error('Izdanje nije zavrseno.\n'+error.message);
        process.exitCode = 1;
    }
}
