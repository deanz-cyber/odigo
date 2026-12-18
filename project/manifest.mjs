#!/usr/bin/env node
// Update Manifest Generator and Signer
// Generates latest.yml for electron-updater and signs it with RSA-SHA256

import { createHash, createSign, createVerify, generateKeyPairSync, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, extname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const RELEASE_DIR = join(__dirname, 'release');
const BUILD_DIR = join(__dirname, 'build');
const KEYS_DIR = join(BUILD_DIR, 'keys');

function ensureDir(dir) {
    mkdirSync(dir, { recursive: true });
}

function sha512File(filepath) {
    const buffer = readFileSync(filepath);
    return createHash('sha512').update(buffer).digest('hex');
}

function signData(data, privateKey) {
    const sign = createSign('RSA-SHA256');
    sign.update(data);
    sign.end();
    return sign.sign(privateKey, 'base64');
}

function verifyData(data, signature, publicKey) {
    const verify = createVerify('RSA-SHA256');
    verify.update(data);
    verify.end();
    return verify.verify(publicKey, signature, 'base64');
}

function generateKeyPair() {
    ensureDir(KEYS_DIR);
    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
        modulusLength: 4096,
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const keyId = `odigo-${Date.now()}`;
    writeFileSync(join(KEYS_DIR, `${keyId}.pub`), publicKey);
    writeFileSync(join(KEYS_DIR, `${keyId}.key`), privateKey);
    console.log(`Generated key pair: ${keyId}`);
    console.log(`Public key: ${join(KEYS_DIR, `${keyId}.pub`)}`);
    console.log(`Private key: ${join(KEYS_DIR, `${keyId}.key`)}`);
    return { keyId, publicKey, privateKey };
}

function loadPrivateKey(keyPath) {
    return readFileSync(keyPath, 'utf8');
}

function loadPublicKey(keyPath) {
    return readFileSync(keyPath, 'utf8');
}

function getLatestPrivateKey() {
    const files = readdirSync(KEYS_DIR).filter(f => f.endsWith('.key')).sort().reverse();
    if (files.length === 0) return null;
    return loadPrivateKey(join(KEYS_DIR, files[0]));
}

function getLatestPublicKey() {
    const files = readdirSync(KEYS_DIR).filter(f => f.endsWith('.pub')).sort().reverse();
    if (files.length === 0) return null;
    return loadPublicKey(join(KEYS_DIR, files[0]));
}

function generateManifest(releaseDir, version, channel = 'stable') {
    const files = readdirSync(releaseDir).filter(f => {
        const ext = extname(f).toLowerCase();
        return ['.exe', '.msi', '.zip', '.dmg', '.AppImage', '.deb', '.rpm', '.apk', '.aab'].includes(ext);
    });

    if (files.length === 0) {
        throw new Error('No installer files found in release directory');
    }

    const packages = files.map(file => {
        const filepath = join(releaseDir, file);
        const stats = statSync(filepath);
        const sha512 = sha512File(filepath);
        return {
            filename: file,
            url: `${process.env.ODIGO_UPDATE_URL || 'https://odigo.run.place/updates/desktop/'}${file}`,
            size: stats.size,
            sha512,
            architecture: process.arch === 'x64' ? 'x64' : 'arm64',
        };
    });

    const manifest = {
        version,
        channel,
        releaseDate: new Date().toISOString(),
        packages,
        path: packages[0]?.filename,
        sha512: packages[0]?.sha512,
        files: packages.map(p => ({
            url: p.filename,
            sha512: p.sha512,
            size: p.size,
        })),
    };

    return manifest;
}

function signManifest(manifest, privateKey) {
    const manifestStr = renderManifest(manifest, false);
    const signature = signData(manifestStr, privateKey);
    return { ...manifest, signature };
}

function renderManifest(manifest, includeSignature = true) {
    const signature = includeSignature && manifest.signature ? `\nsignature: ${manifest.signature}` : '';
    return `version: ${manifest.version}
channel: ${manifest.channel}
releaseDate: ${manifest.releaseDate}
path: ${manifest.path}
sha512: ${manifest.sha512}
files:
${manifest.files.map(f => `  - url: ${f.url}
    sha512: ${f.sha512}
    size: ${f.size}`).join('\n')}${signature}
`;
}

function writeManifest(manifest, outputPath) {
    writeFileSync(outputPath, renderManifest(manifest));
    console.log(`Manifest written to ${outputPath}`);
}

function main() {
    const args = process.argv.slice(2);
    const command = args[0];

    if (command === 'generate-keys') {
        generateKeyPair();
        return;
    }

    if (command === 'sign') {
        const version = args[1] || '2.0.0';
        const channel = args[2] || 'stable';
        const privateKeyPath = args[3];

        if (!privateKeyPath) {
            const key = getLatestPrivateKey();
            if (!key) {
                console.error('No private key found. Run "generate-keys" first or provide a key path.');
                process.exit(1);
            }
            const manifest = generateManifest(RELEASE_DIR, version, channel);
            const signed = signManifest(manifest, key);
            writeManifest(signed, join(RELEASE_DIR, 'latest.yml'));
            console.log('Manifest signed successfully');
            return;
        }

        const privateKey = loadPrivateKey(privateKeyPath);
        const manifest = generateManifest(RELEASE_DIR, version, channel);
        const signed = signManifest(manifest, privateKey);
        writeManifest(signed, join(RELEASE_DIR, 'latest.yml'));
        console.log('Manifest signed successfully');
        return;
    }

    if (command === 'verify') {
        const manifestPath = args[1] || join(RELEASE_DIR, 'latest.yml');
        const publicKeyPath = args[2];

        const manifestContent = readFileSync(manifestPath, 'utf8');
        const lines = manifestContent.split('\n');
        let signature = null;
        const manifestLines = [];

        for (const line of lines) {
            if (line.startsWith('signature: ')) {
                signature = line.slice('signature: '.length).trim();
            } else {
                manifestLines.push(line);
            }
        }

        if (!signature) {
            console.error('No signature found in manifest');
            process.exit(1);
        }

        const manifestStr = manifestLines.join('\n');
        let publicKey;
        if (publicKeyPath) {
            publicKey = loadPublicKey(publicKeyPath);
        } else {
            publicKey = getLatestPublicKey();
            if (!publicKey) {
                console.error('No public key found');
                process.exit(1);
            }
        }

        const valid = verifyData(manifestStr, signature, publicKey);
        if (valid) {
            console.log('Signature verification: VALID');
        } else {
            console.error('Signature verification: INVALID');
            process.exit(1);
        }
        return;
    }

    console.log(`
Usage: node manifest.mjs <command> [args]

Commands:
  generate-keys                    Generate RSA key pair for signing
  sign <version> [channel] [key]   Sign manifest with private key
  verify [manifest] [key]          Verify manifest signature

Examples:
  node manifest.mjs generate-keys
  node manifest.mjs sign 2.0.0 stable
  node manifest.mjs sign 2.0.0 stable build/keys/odigo-123.key
  node manifest.mjs verify release/latest.yml build/keys/odigo-123.pub
`);
}

main();
