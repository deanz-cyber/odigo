import { pathToFileURL } from 'node:url';
import { openRadarStore } from '../radar-storage.mjs';

export function startAiWorker(queue) {
    const active = new Set();
    let stopped = false;
    let timer;
    function poll() {
        if (stopped) return;
        try {
            queue.refreshPresence();
            const concurrency = queue.concurrency();
            for (let i = active.size; i < concurrency; i++) {
                const task = queue.processOne().catch(reportFailure).finally(() => active.delete(task));
                active.add(task);
            }
        } catch (error) {
            reportFailure(error);
        }
        timer = setTimeout(poll, 1000);
        timer.unref();
    }
    poll();
    return async () => {
        stopped = true;
        clearTimeout(timer);
        await Promise.all(active);
    };
}

function reportFailure(error) {
    console.error('Odigo AI queue: internal worker failure.', error?.code === 'ERR_SQLITE_ERROR' ? 'SQLite' : '');
}

async function drainQueue() {
    const store = openRadarStore(undefined, { requireExisting: true, requireCurrent: true });
    let stopping = false;
    const stop = () => { stopping = true; };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    const stopStarting = Date.now() + 30_000;
    const deadline = stopStarting + 120_000;
    try {
        const queue = store.operations.aiMessaging;
        queue.refreshPresence();
        for (let i = 0; i < 25 && !stopping && Date.now() < stopStarting; i++) {
            if (!await queue.processOne({ deadline })) break;
        }
    } finally {
        process.off('SIGINT', stop);
        process.off('SIGTERM', stop);
        store.close();
    }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
    await drainQueue().catch(error => {
        reportFailure(error);
        process.exitCode = 1;
    });
}
