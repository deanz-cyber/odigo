export function connectRadarRealtime({ updates, changed, connection }) {
    let stopped = false;
    let revision = null;
    let retryDelay = 1000;
    let retryTimer;
    let active;

    async function poll() {
        if (stopped) return;
        active = new AbortController();
        const request = active;
        const timeout = setTimeout(() => request.abort(), 22000);
        try {
            const result = await updates(revision, request.signal);
            if (stopped) return;
            connection(true);
            retryDelay = 1000;
            if (result.revision !== revision) changed();
            revision = result.revision;
            retryTimer = setTimeout(poll, 0);
        } catch {
            if (stopped) return;
            connection(false);
            revision = null;
            retryTimer = setTimeout(poll, retryDelay);
            retryDelay = Math.min(retryDelay * 2, 15000);
        } finally {
            clearTimeout(timeout);
            active = undefined;
        }
    }

    void poll();
    return {
        close() {
            stopped = true;
            clearTimeout(retryTimer);
            active?.abort();
        },
    };
}
