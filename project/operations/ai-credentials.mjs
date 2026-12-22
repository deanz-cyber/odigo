import { execFileSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, linkSync, lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const secretPattern = /^ODIGO_AI_KEY_[A-Z0-9_]{1,64}$/;
const recovery = 'AI master key is missing or inaccessible. Restore the original key or its deployment configuration.';
const directory = join(homedir(), '.odigo-secrets');
const filename = join(directory, 'ai-master.key');

export function masterKey(canInitialize = false) {
    const managed = process.env.ODIGO_AI_MASTER_KEY;
    if (managed !== undefined) {
        if (!/^[0-9a-f]{64}$/i.test(managed)) throw new Error('ODIGO_AI_MASTER_KEY must contain 64 hexadecimal characters.');
        return Buffer.from(managed, 'hex');
    }
    const read = () => {
        if (!lstatSync(directory).isDirectory() || !lstatSync(filename).isFile()) throw new Error(recovery);
        if (process.platform !== 'win32') {
            chmodSync(directory, 0o700);
            chmodSync(filename, 0o600);
        }
        const key = readFileSync(filename);
        if (key.length !== 32) throw new Error(recovery);
        return key;
    };
    try { return read(); } catch (error) {
        if (error.code !== 'ENOENT' || !canInitialize) throw new Error(recovery);
    }
    try {
        mkdirSync(directory, { mode: 0o700, recursive: true });
        if (!lstatSync(directory).isDirectory()) throw new Error(recovery);
        if (process.platform === 'win32') {
            const system = join(process.env.SystemRoot || 'C:\\Windows', 'System32');
            const sid = execFileSync(join(system, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true })
                .match(/S-1-[\d-]+/)?.[0];
            if (!sid) throw new Error(recovery);
            execFileSync(join(system, 'icacls.exe'), [directory, '/inheritance:r', '/grant:r', `*${sid}:(OI)(CI)F`],
                { windowsHide: true, stdio: 'ignore' });
        } else chmodSync(directory, 0o700);
        const temporary = join(directory, randomBytes(16).toString('hex'));
        try {
            writeFileSync(temporary, randomBytes(32), { flag: 'wx', mode: 0o600 });
            try { linkSync(temporary, filename); } catch (error) { if (error.code !== 'EEXIST') throw error; }
        } finally {
            try { unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
        }
        return read();
    } catch { throw new Error(recovery); }
}

const aad = (id, endpoint) => Buffer.from(JSON.stringify([1, id, endpoint]));

export function encryptCredential(key, id, endpoint, secret) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(aad(id, endpoint));
    const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
    return { ciphertext, nonce, tag: cipher.getAuthTag(), version: 1 };
}

export function decryptCredential(key, provider) {
    if (provider.credential_version !== 1) throw new Error('Unsupported AI credential encryption version.');
    const decipher = createDecipheriv('aes-256-gcm', key, provider.credential_nonce);
    decipher.setAAD(aad(provider.id, provider.base_url));
    decipher.setAuthTag(provider.credential_tag);
    return Buffer.concat([decipher.update(provider.credential_ciphertext), decipher.final()]).toString('utf8');
}

export function resolveCredential(provider, local) {
    if (provider.credential_mode === 'database' && provider.credential_ciphertext) {
        let key;
        try { key = masterKey(); } catch (error) { return { error: error.message }; }
        try { return { key: decryptCredential(key, provider) }; }
        catch { return { error: 'AI credential cannot be decrypted. Restore the original master key or replace the credential.' }; }
    }
    if (provider.credential_mode === 'environment' && secretPattern.test(provider.secret_reference ?? '')) {
        const key = process.env[provider.secret_reference];
        if (key) return { key };
    }
    if (provider.credential_mode === 'none' && local) return {};
    return { error: 'Provider credential is not configured. Save an API key or configure its environment reference.' };
}
