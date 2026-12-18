import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const settings = JSON.parse(readFileSync(join(root, 'clients.json'), 'utf8'));
const origin = new URL(process.env.ODIGO_SERVER_ORIGIN ?? settings.origin);
if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/') throw new Error('Invalid HTTPS origin.');
const embeddedWebAssets = process.env.ODIGO_ANDROID_EMBEDDED === '1';
const androidMedia = {
    'avatars/galleries.webp': 'assets/avatar-galleries.webp',
    'avatars/gallery.webp': 'assets/avatar-gallery.webp',
    'odigo-classic/RadarStatus.png': 'assets/odigo-classic/RadarStatus.png',
    ...Object.fromEntries(['heart', 'smiling', 'winking'].map(name =>
        [`emoticons/${name}.png`, `assets/emoticons/${name}.png`])),
    ...Object.fromEntries(['Button', 'WingOpen', 'GoRadar', 'GoEnd', 'MsgArrived', 'LoadClient'].map(name =>
        [`sound/${name}.wav`, `audio/${name}.wav`])),
};

export default defineConfig({
    base: embeddedWebAssets ? '/' : '/mobile/',
    plugins: embeddedWebAssets ? [{
        name: 'odigo-android-media',
        generateBundle() {
            for (const [fileName, sourcePath] of Object.entries(androidMedia)) {
                this.emitFile({ type: 'asset', fileName, source: readFileSync(join(root, sourcePath)) });
            }
        },
    }] : [],
    define: { 'import.meta.env.VITE_API_ORIGIN': JSON.stringify(origin.origin) },
    esbuild: { jsx: 'automatic' },
    build: {
        outDir: embeddedWebAssets ? 'dist-android' : 'dist',
        rollupOptions: {
            output: {
                entryFileNames: 'app.js',
                assetFileNames: '[name][extname]',
                inlineDynamicImports: true,
            },
        },
    },
});
