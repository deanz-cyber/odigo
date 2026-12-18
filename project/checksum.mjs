#!/usr/bin/env node
// Release Package Checksum Generator
// Generates SHA-512 checksums for all release packages

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const RELEASE_DIR = join(__dirname, 'release');

function sha512File(filepath) {
    const buffer = readFileSync(filepath);
    return createHash('sha512').update(buffer).digest('hex');
}

function main() {
    const files = readdirSync(RELEASE_DIR).filter(f => {
        const ext = extname(f).toLowerCase();
        return ['.exe', '.msi', '.zip', '.dmg', '.AppImage', '.deb', '.rpm', '.apk', '.aab', '.yml', '.yaml', '.json'].includes(ext);
    });

    if (files.length === 0) {
        console.log('No release files found');
        return;
    }

    const checksums = [];
    for (const file of files.sort()) {
        const filepath = join(RELEASE_DIR, file);
        const stats = statSync(filepath);
        const sha512 = sha512File(filepath);
        checksums.push(`${sha512}  ${file}`);
        console.log(`${sha512}  ${file} (${stats.size} bytes)`);
    }

    const checksumContent = checksums.join('\n') + '\n';
    writeFileSync(join(RELEASE_DIR, 'SHA512SUMS'), checksumContent);
    console.log(`\nChecksums written to ${join(RELEASE_DIR, 'SHA512SUMS')}`);

    // Also generate JSON format for programmatic use
    const jsonChecksums = files.sort().map(file => {
        const filepath = join(RELEASE_DIR, file);
        const stats = statSync(filepath);
        const sha512 = sha512File(filepath);
        return { filename: file, sha512, size: stats.size };
    });
    writeFileSync(join(RELEASE_DIR, 'SHA512SUMS.json'), JSON.stringify(jsonChecksums, null, 2));
    console.log(`JSON checksums written to ${join(RELEASE_DIR, 'SHA512SUMS.json')}`);
}

main();
