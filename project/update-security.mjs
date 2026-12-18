import { createHash, createVerify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getVersion, compareVersions } from './version.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_KEY_PATH = join(__dirname, 'build', 'keys', 'update-public.pem');

let cachedPublicKey = null;

function loadPublicKey() {
    if (cachedPublicKey) return cachedPublicKey;
    try {
        cachedPublicKey = readFileSync(PUBLIC_KEY_PATH, 'utf8');
        return cachedPublicKey;
    } catch {
        return null;
    }
}

export function verifySignature(data, signatureB64) {
    const publicKey = loadPublicKey();
    if (!publicKey) {
        console.warn('No public key available for signature verification');
        return { valid: false, error: 'No public key configured' };
    }
    try {
        const verify = createVerify('RSA-SHA256');
        verify.update(data);
        verify.end();
        const valid = verify.verify(publicKey, signatureB64, 'base64');
        return { valid, error: valid ? null : 'Signature verification failed' };
    } catch (error) {
        return { valid: false, error: `Verification error: ${error.message}` };
    }
}

export function verifySHA512(filePath, expectedHash) {
    try {
        const buffer = readFileSync(filePath);
        const hash = createHash('sha512').update(buffer).digest('hex');
        const valid = hash.toLowerCase() === expectedHash.toLowerCase();
        return { valid, hash, expected: expectedHash, error: valid ? null : 'SHA-512 mismatch' };
    } catch (error) {
        return { valid: false, error: `Hash verification error: ${error.message}` };
    }
}

export function checkDowngradeProtection(newVersion, currentVersion = getVersion()) {
    const cmp = compareVersions(newVersion, currentVersion);
    if (cmp < 0) {
        return { allowed: false, error: `Downgrade from ${currentVersion} to ${newVersion} is not allowed` };
    }
    if (cmp === 0) {
        return { allowed: false, error: `Version ${newVersion} is already installed` };
    }
    return { allowed: true };
}

export function enforceHTTPS(url) {
    let parsed;
    try {
        parsed = new URL(url);
    } catch {
        return { allowed: false, error: 'Invalid update URL' };
    }
    if (parsed.protocol !== 'https:') {
        return { allowed: false, error: 'HTTPS required for update downloads' };
    }
    const allowedHosts = ['odigo.run.place', 'updates.odigo.run.place'];
    if (!allowedHosts.some(h => parsed.hostname === h || parsed.hostname.endsWith('.' + h))) {
        return { allowed: false, error: `Update host not allowed: ${parsed.hostname}` };
    }
    return { allowed: true };
}

export function validateUpdateManifest(manifest) {
    const errors = [];
    if (!manifest.version || !/^\d+\.\d+\.\d+$/.test(manifest.version)) {
        errors.push('Invalid version format');
    }
    if (!manifest.files || !Array.isArray(manifest.files) || manifest.files.length === 0) {
        errors.push('No files in manifest');
    }
    for (const file of manifest.files || []) {
        if (!file.url || !file.sha512 || !Number.isSafeInteger(file.size) || file.size <= 0) {
            errors.push(`Invalid file entry: ${file.url}`);
        }
        if (file.url && /^[a-z][a-z\d+.-]*:/i.test(file.url) && !enforceHTTPS(file.url).allowed) {
            errors.push(`Invalid update URL for ${file.url}`);
        }
        if (file.sha512 && !/^[a-f0-9]{128}$/i.test(file.sha512)) {
            errors.push(`Invalid SHA-512 for ${file.url}`);
        }
    }
    return { valid: errors.length === 0, errors };
}

export function getCurrentVersion() {
    return getVersion();
}
