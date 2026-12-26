import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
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

function androidDevConfig() {
    const api = new URL(process.env.ODIGO_ANDROID_LOCAL_API || origin.origin);
    if (api.origin !== origin.origin && (api.protocol !== 'http:' || api.hostname !== '127.0.0.1' ||
        api.href !== api.origin + '/')) throw new Error('Local API must be an HTTP loopback origin.');
    const proxy = {
        target: api.origin,
        changeOrigin: true,
        configure(server) {
            server.on('proxyReq', (outgoing, incoming) => {
                if (incoming.headers.origin) outgoing.setHeader('Origin', api.origin);
            });
        },
    };
    return {
        base: '/',
        plugins: [react()],
        define: {
            'import.meta.env.VITE_API_ORIGIN': JSON.stringify(''),
        },
        server: {
            host: '127.0.0.1',
            port: 5173,
            strictPort: true,
            cors: false,
            hmr: { host: 'localhost', clientPort: 5173 },
            watch: { ignored: ['**/android/**', '**/dist-android/**'] },
            proxy: Object.fromEntries(['/api/', '/avatars/', '/sound/', '/emoticons/', '/odigo-classic/',
                '/radar-skin/', '/android/', '/downloads/'].map(path => [path, proxy])),
        },
    };
}

export default defineConfig(({ command, mode }) => command === 'serve' && mode === 'android-dev' ? androidDevConfig() : ({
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
}));
