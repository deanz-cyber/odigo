import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import bcrypt from './vendor/bcryptjs-3.0.3.mjs';

const derive = promisify(scrypt);
const scryptOptions = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 ** 2 };
const scryptPattern = /^scrypt-v1:([0-9a-f]{32}):([0-9a-f]{64})$/;
const bcryptPattern = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

export function normalizeEmail(email) {
    return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

export function isPortablePasswordHash(hash) {
    return typeof hash === 'string' && (scryptPattern.test(hash) || bcryptPattern.test(hash));
}

export function rateKey(scope, value) {
    return createHash('sha256').update(scope).update('\0').update(value).digest('hex');
}

export async function hashPassword(password) {
    const salt = randomBytes(16);
    const key = await derive(password, salt, 32, scryptOptions);
    return `scrypt-v1:${salt.toString('hex')}:${key.toString('hex')}`;
}

export async function verifyPassword(password, hash) {
    if (typeof hash === 'string' && bcryptPattern.test(hash)) {
        return { valid: await bcrypt.compare(password, hash), upgrade: true };
    }
    const parts = typeof hash === 'string' ? scryptPattern.exec(hash) : null;
    const salt = parts ? Buffer.from(parts[1], 'hex') : Buffer.alloc(16);
    const key = await derive(password, salt, 32, scryptOptions);
    return { valid: Boolean(parts && timingSafeEqual(key, Buffer.from(parts[2], 'hex'))), upgrade: false };
}
