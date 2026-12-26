import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export async function startTestServer(env = {}) {
    const directory = await mkdtemp(join(tmpdir(), 'odigo-mobile-test-'));
    const database = join(directory, 'test.sqlite');
    const child = spawn(process.execPath, ['server.mjs'], {
        cwd: new URL('../../', import.meta.url), stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, ...env, RADAR_PORT: '0', RADAR_DB_PATH: database, RADAR_LAN_IP: '' },
    });
    const lines = createInterface({ input: child.stdout });
    let stderr = '';
    child.stderr.on('data', buffer => { stderr += buffer; });
    const closed = once(child, 'exit');
    let base;
    try {
        const [line] = await Promise.race([
            once(lines, 'line'), closed.then(() => { throw new Error(stderr || 'Test server exited.'); }),
        ]);
        base = new URL(line.slice('Radar Chat: '.length)).origin;
    } catch (error) { child.kill(); await rm(directory, { recursive: true, force: true }); throw error; }
    return {
        base, database,
        async close() { child.kill(); await closed; await rm(directory, { recursive: true, force: true }); },
    };
}
export async function post(base, route, payload = {}, token) {
    return fetch(base + '/api/' + route, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: JSON.stringify(payload),
    });
}
export async function register(base, name) {
    const email = name.toLowerCase().replace(/[^a-z0-9]/g, '') + '@example.test';
    const response = await post(base, 'register', { name, email, password: 'StudioTest-1234' });
    if (response.status !== 201) throw new Error('Test registration failed for ' + name);
    return { ...await response.json(), email };
}
