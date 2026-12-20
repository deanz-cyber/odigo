import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

export const keys = ['ODIGO_ANDROID_KEYSTORE','ODIGO_ANDROID_STORE_PASSWORD','ODIGO_ANDROID_KEY_ALIAS','ODIGO_ANDROID_KEY_PASSWORD'];
export const cert = ['CSC_LINK','CSC_KEY_PASSWORD'];

export function check(clients, env=process.env) {
    const issues = [];
    const missing = names => names.filter(name=>!env[name]);
    let fingerprint;
    if (clients.includes('desktop')) {
        const absent = missing(cert);
        if (absent.length) issues.push('Windows: nedostaje '+absent.join(', '));
        if (env.CSC_LINK && isAbsolute(env.CSC_LINK) && !existsSync(env.CSC_LINK))
            issues.push('Windows: CSC_LINK ne vodi do postojeceg sertifikata.');
        if (env.WIN_CSC_LINK || env.WIN_CSC_KEY_PASSWORD)
            issues.push('Windows: uklonite WIN_CSC_LINK i WIN_CSC_KEY_PASSWORD iz ove sesije da ne zamene CSC_LINK.');
    }
    if (clients.includes('android')) {
        const absent = missing(keys);
        if (absent.length) issues.push('Android: nedostaje '+absent.join(', '));
        const java = env.JAVA_HOME && join(env.JAVA_HOME,'bin','java.exe');
        const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT || join(env.LOCALAPPDATA || '.','Android','Sdk');
        if (!existsSync(join(sdk,'platforms','android-35','android.jar'))) issues.push('Android: proverite SDK Platform 35 i ANDROID_HOME.');
        const tools = join(sdk,'build-tools');
        if (!existsSync(tools) || !readdirSync(tools).some(v=>/^\d+\.\d+\.\d+$/.test(v) && existsSync(join(tools,v,'apksigner.bat'))))
            issues.push('Android: instalirajte SDK Build-Tools sa apksigner.bat.');
        if (!java || !existsSync(java)) issues.push('Android: podesite JAVA_HOME na JDK 21.');
        else if (!absent.length) {
            try {
                if (!isAbsolute(env.ODIGO_ANDROID_KEYSTORE)) throw Error();
                fingerprint = execFileSync(java,[fileURLToPath(new URL('./CheckAndroidKey.java',import.meta.url))],
                    {env,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
                if (!/^[a-f0-9]{64}$/.test(fingerprint)) throw Error();
            } catch {
                issues.push('Android: proverite JDK 21, apsolutnu putanju keystore-a, alias, lozinke i vazenje produkcijskog kljuca.');
            }
        }
    }
    return {issues,fingerprint};
}
