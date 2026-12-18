#!/usr/bin/env node
// Release Build and Publish Script
// Orchestrates the complete release process for Odigo Desktop

import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = __dirname;
const RELEASE_DIR = join(PROJECT_DIR, 'release');

function run(cmd, cwd = PROJECT_DIR) {
    console.log(`$ ${cmd}`);
    try {
        execSync(cmd, { cwd, stdio: 'inherit', shell: true });
    } catch (error) {
        console.error(`Command failed: ${cmd}`);
        process.exit(1);
    }
}

function readVersion() {
    const pkg = JSON.parse(readFileSync(join(PROJECT_DIR, 'package.json'), 'utf8'));
    return pkg.version;
}

function writeVersion(version) {
    const pkgPath = join(PROJECT_DIR, 'package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    pkg.version = version;
    writeFileSync(pkgPath, JSON.stringify(pkg, null, 2));

    const versionsPath = join(PROJECT_DIR, 'versions.json');
    const versions = JSON.parse(readFileSync(versionsPath, 'utf8'));
    for (const component of Object.keys(versions)) {
        versions[component].version = version;
        versions[component].buildDate = new Date().toISOString();
        versions[component].build += 1;
    }
    writeFileSync(versionsPath, JSON.stringify(versions, null, 2));
}

function main() {
    const args = process.argv.slice(2);
    const command = args[0];

    if (command === 'version') {
        const version = args[1];
        if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
            console.error('Usage: node release.mjs version <MAJOR.MINOR.PATCH>');
            process.exit(1);
        }
        writeVersion(version);
        console.log(`Version updated to ${version}`);
        return;
    }

    if (command === 'build') {
        const version = readVersion();
        console.log(`Building Odigo Desktop ${version}...`);

        // Install dependencies
        run('npm ci');

        // Build with electron-builder
        run('npm run dist');

        // Generate checksums
        run('node checksum.mjs');

        // Sign manifest if key exists
        const keysDir = join(PROJECT_DIR, 'build', 'keys');
        const keyFiles = existsSync(keysDir) ? readdirSync(keysDir).filter(f => f.endsWith('.key')) : [];
        if (keyFiles.length > 0) {
            run(`node manifest.mjs sign ${version} stable`);
        }

        console.log(`Build complete. Artifacts in ${RELEASE_DIR}`);
        return;
    }

    if (command === 'publish') {
        const version = readVersion();
        const channel = args[1] || 'stable';

        if (!['stable', 'beta', 'dev'].includes(channel)) {
            console.error('Invalid channel. Use: stable, beta, or dev');
            process.exit(1);
        }

        console.log(`Publishing version ${version} to ${channel} channel...`);

        // Build first
        run('node release.mjs build');

        // Publish using electron-builder
        run(`npm run build -- --publish=${channel === 'stable' ? 'always' : channel}`);

        console.log(`Published to ${channel} channel`);
        return;
    }

    if (command === 'full') {
        const version = args[1];
        const channel = args[2] || 'stable';

        if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
            console.error('Usage: node release.mjs full <version> [channel]');
            process.exit(1);
        }

        if (!['stable', 'beta', 'dev'].includes(channel)) {
            console.error('Invalid channel. Use: stable, beta, or dev');
            process.exit(1);
        }

        console.log(`=== Full Release Process: ${version} (${channel}) ===`);

        // Update version
        writeVersion(version);

        // Build and publish
        run(`node ../release.mjs publish ${channel}`);

        console.log(`=== Release ${version} complete ===`);
        return;
    }

    console.log(`
Usage: node release.mjs <command> [args]

Commands:
  version <version>              Update version in package.json and versions.json
  build                          Build desktop app with electron-builder
  publish [channel]              Build and publish to channel (stable|beta|dev)
  full <version> [channel]       Complete release: version bump, build, publish

Examples:
  node release.mjs version 2.1.0
  node release.mjs build
  node release.mjs publish beta
  node release.mjs full 2.1.0 stable
`);
}

main();
