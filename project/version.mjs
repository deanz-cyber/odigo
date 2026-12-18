import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));
const versions = JSON.parse(readFileSync(join(root, 'versions.json'), 'utf8'));

export const VERSIONS = versions;
export const CURRENT_VERSION = versions.desktop.version;
export const CURRENT_CHANNEL = versions.desktop.channel;
export const CURRENT_BUILD = versions.desktop.build;
export const MINIMUM_CLIENT_VERSION = versions.desktop.minimumClientVersion;

export function getVersion(component = 'desktop') {
    return versions[component]?.version ?? '0.0.0';
}

export function getChannel(component = 'desktop') {
    return versions[component]?.channel ?? 'stable';
}

export function getBuild(component = 'desktop') {
    return versions[component]?.build ?? 1;
}

export function getMinimumClientVersion(component = 'desktop') {
    return versions[component]?.minimumClientVersion ?? '1.0.0';
}

export function getFullVersionString(component = 'desktop') {
    const v = versions[component];
    if (!v) return '0.0.0';
    return `${v.version}+build.${v.build}.${v.channel}`;
}

export function satisfies(version, range) {
    const [major, minor, patch] = version.split('.').map(Number);
    const [rMajor, rMinor, rPatch] = range.split('.').map(Number);
    if (major > rMajor) return true;
    if (major < rMajor) return false;
    if (minor > rMinor) return true;
    if (minor < rMinor) return false;
    return patch >= rPatch;
}

export function compareVersions(a, b) {
    const [aMajor, aMinor, aPatch] = a.split('.').map(Number);
    const [bMajor, bMinor, bPatch] = b.split('.').map(Number);
    if (aMajor !== bMajor) return aMajor - bMajor;
    if (aMinor !== bMinor) return aMinor - bMinor;
    return aPatch - bPatch;
}