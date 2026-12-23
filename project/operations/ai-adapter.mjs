import { lookup } from 'node:dns/promises';
import { request as http } from 'node:http';
import { request as https } from 'node:https';
import { BlockList, isIPv4 } from 'node:net';
import { resolveCredential } from './ai-credentials.mjs';

export const modelPattern = /^(?=.{1,150}$)~?[a-z\d][a-z\d._:/-]*$/i;
const blocked = new BlockList();
for (const [address, bits] of [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
    ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
    ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
    ['203.0.113.0', 24], ['224.0.0.0', 3], ['168.63.129.16', 32],
]) blocked.addSubnet(address, bits);

export function providerUrl(value) {
    if (typeof value !== 'string' || value.length > 400 || !/^https?:\/\/[^/?#@\\\s]+(?:\/[\w./-]*)?$/i.test(value)) {
        throw new Error('Enter a valid provider base URL.');
    }
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash || !/^\/(?:[\w.-]+\/)*[\w.-]*\/?$/.test(url.pathname)) {
        throw new Error('Provider URL cannot include credentials, query parameters or an unsafe path.');
    }
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    const normalized = url.href.replace(/\/$/, '');
    if (local) {
        const approved = (process.env.ODIGO_AI_LOCAL_ENDPOINTS ?? '').split(',').map(entry => entry.trim().replace(/\/$/, ''));
        if (!approved.includes(normalized)) throw new Error('Local endpoint is not approved by the server.');
    } else if (url.protocol !== 'https:' || !url.hostname.includes('.') ||
        (isIPv4(url.hostname) && blocked.check(url.hostname))) {
        throw new Error('External providers require a public HTTPS endpoint.');
    }
    return { url: normalized, local, hostname: url.hostname };
}

// Native fetch dispatcher pins the validated address; TLS still authenticates the original hostname.
function pinnedDispatcher(address) {
    return {
        dispatch(options, handler) {
            const { origin, path, method, headers, body } = options;
            const url = new URL(origin);
            const req = (url.protocol === 'https:' ? https : http)(url, {
                path, method, headers, agent: false, family: 4,
                lookup: (_hostname, options, callback) => options.all
                    ? callback(null, [{ address, family: 4 }]) : callback(null, address, 4),
            });
            handler.onConnect(() => req.destroy());
            req.on('error', error => handler.onError(error));
            req.on('response', response => {
                response.on('error', error => handler.onError(error));
                const resume = () => response.resume();
                if (handler.onHeaders(response.statusCode, response.rawHeaders.map(value => Buffer.from(value)),
                    resume, response.statusMessage) === false) response.pause();
                response.on('data', chunk => { if (handler.onData(chunk) === false) response.pause(); });
                response.on('end', () => handler.onComplete([]));
            });
            void (async () => {
                try {
                    if (body && typeof body !== 'string' && !Buffer.isBuffer(body)) {
                        for await (const chunk of body) {
                            if (req.destroyed) return;
                            await new Promise((resolve, reject) => req.write(chunk, error => error ? reject(error) : resolve()));
                        }
                        req.end();
                    } else req.end(body);
                } catch (error) { req.destroy(error); }
            })();
            return true;
        },
    };
}

function tokens(value) {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
}
export function estimateCost(provider, input, output) {
    if ([input, output, provider.input_price_per_million, provider.output_price_per_million].some(value => value == null)) return null;
    return (input * provider.input_price_per_million + output * provider.output_price_per_million) / 1e6;
}

export function providerAdapter(provider) {
    if (provider.adapter_type !== 'openai_compatible') throw new Error('Unsupported provider adapter.');
    async function call(path, payload, normalize, timeoutMs = provider.timeout_ms) {
        const start = performance.now();
        const abort = new AbortController();
        const timeout = setTimeout(() => abort.abort(), timeoutMs);
        let http_status = null;
        let dispatched = false;
        const finish = data => ({ provider: provider.name, http_status, latency_ms: Math.round(performance.now() - start), ...data });
        try {
            const endpoint = providerUrl(provider.base_url);
            const credential = resolveCredential(provider, endpoint.local);
            if (credential.error) return finish({ ok: false, retry_safe: true, auth_status: 'not_ready', error: credential.error });
            const { key } = credential;
            let address = '127.0.0.1';
            if (!endpoint.local) {
                const addresses = await Promise.race([
                    lookup(endpoint.hostname, { family: 4, all: true }),
                    new Promise((_, reject) => abort.signal.addEventListener('abort', reject, { once: true })),
                ]);
                if (!addresses.length || addresses.some(({ address }) => blocked.check(address))) {
                    return finish({ ok: false, retry_safe: true, error: 'Provider resolves to a blocked destination.' });
                }
                address = addresses[0].address;
            }
            const headers = { accept: 'application/json', 'accept-encoding': 'identity' };
            if (key) headers.authorization = 'Bearer ' + key;
            if (payload) headers['content-type'] = 'application/json';
            dispatched = true;
            const response = await fetch(endpoint.url + path, {
                method: payload ? 'POST' : 'GET', headers, body: payload && JSON.stringify(payload),
                signal: abort.signal, redirect: 'manual', dispatcher: pinnedDispatcher(address),
            });
            http_status = response.status;
            if (!response.ok) {
                await response.body?.cancel();
                const rejected = http_status === 401 || http_status === 403;
                const error = rejected ? 'API key rejected or lacks permission. Verify or replace the key.'
                    : http_status === 402 ? 'Insufficient provider credits. Check the account balance or select a free model.'
                    : http_status === 429 ? 'Provider rate limit reached. Retry later.'
                    : payload && http_status === 404 ? 'Model unavailable or unsupported. Refresh models and check the model ID.'
                    : payload && (http_status === 400 || http_status === 422) ? 'Provider rejected the request. Verify the model ID and supported settings.'
                    : http_status >= 500 ? 'Provider unavailable. Retry later.'
                    : http_status >= 300 && http_status < 400 ? 'Provider redirects are not allowed.'
                    : 'Provider returned an HTTP error. Verify the base URL and provider setup.';
                const header = response.headers.get('retry-after');
                const seconds = header && /^\d{1,10}$/.test(header) ? Number(header) : null;
                const retryAt = seconds === null ? Date.parse(header ?? '') : Date.now() + seconds * 1000;
                return finish({ ok: false, auth_status: rejected ? 'rejected' : 'unverified', error,
                    ...(Number.isFinite(retryAt) && { retry_at: retryAt }) });
            }
            const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
            const unexpectedStream = { ok: false, error_code: 'unexpected_provider_stream',
                error: 'Provider returned an event stream instead of a JSON response. Verify that it supports stream: false.' };
            if (mime === 'text/event-stream' || mime === 'application/x-ndjson' || mime === 'application/ndjson') {
                await response.body?.cancel();
                return finish(unexpectedStream);
            }
            const chunks = [];
            let size = 0;
            for await (const chunk of response.body ?? []) {
                size += chunk.byteLength;
                if (size > 2 * 1024 * 1024) return finish({ ok: false, error: 'Provider response exceeded the size limit.' });
                chunks.push(chunk);
            }
            let data;
            try {
                const body = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)).trimStart();
                if (/^(?:data:|event:|id:|retry:|:)/.test(body)) return finish(unexpectedStream);
                if (!body) return finish({ ok: false, error_code: 'empty_provider_body', error: 'Provider returned an empty HTTP response.' });
                data = JSON.parse(body);
            } catch {
                return finish({ ok: false, error_code: 'invalid_provider_json', error: 'Provider response was not valid UTF-8 JSON.' });
            }
            try {
                const normalized = normalize(data);
                if (key) {
                    if (normalized.models) normalized.models = normalized.models.filter(model => !model.includes(key));
                    for (const field of ['text', 'model', 'finish_reason']) {
                        if (normalized[field]?.includes(key)) normalized[field] = normalized[field].split(key).join('[redacted]');
                    }
                }
                return finish({ ok: true, auth_status: key ? 'accepted' : 'not_required', ...normalized });
            }
            catch { return finish({ ok: false, error_code: 'invalid_provider_response', error: 'Provider JSON did not match the expected API response.' }); }
        } catch {
            return finish({ ok: false, retry_safe: !dispatched,
                error_code: abort.signal.aborted ? 'provider_timeout' : 'provider_connection_failed',
                error: abort.signal.aborted ? 'Provider request timed out.' : 'Provider connection failed.' });
        } finally {
            clearTimeout(timeout);
        }
    }
    function listModels(timeoutMs) {
        return call('/models', null, data => {
            if (!Array.isArray(data?.data)) throw new Error('Invalid model list.');
            const models = data.data.map(item => item?.id)
                .filter(id => typeof id === 'string' && modelPattern.test(id));
            if (data.data.length && !models.length) throw new Error('Invalid model list.');
            return { models: [...new Set(models)].slice(0, 2000), auth_status: 'unverified' };
        }, timeoutMs);
    }
    async function checkConnection() {
        if (provider.base_url !== 'https://openrouter.ai/api/v1') {
            const result = await listModels();
            if (result.ok && provider.credential_mode === 'none') result.auth_status = 'not_required';
            return result;
        }
        const start = performance.now();
        // OpenRouter's catalog is public: only /key verifies the saved credential.
        const auth = await call('/key', null, data => {
            if (data?.data === null || typeof data?.data !== 'object' || Array.isArray(data.data)) {
                throw new Error('Invalid OpenRouter authentication response.');
            }
            return {};
        });
        if (!auth.ok) return auth;
        const remaining = provider.timeout_ms - Math.round(performance.now() - start);
        if (remaining <= 0) return { ...auth, ok: false, http_status: null,
            error_code: 'provider_timeout', error: 'Provider request timed out.' };
        const catalog = await listModels(remaining);
        return { ...catalog, auth_status: auth.auth_status, latency_ms: Math.round(performance.now() - start) };
    }
    return {
        listModels,
        checkConnection,
        generateResponse({ model, messages, temperature, maximum_output_tokens, direct_reply = false }) {
            if (typeof model !== 'string' || !modelPattern.test(model)) throw new Error('Invalid model.');
            const request = { model, messages, temperature, max_tokens: maximum_output_tokens, stream: false };
            if (direct_reply && model === 'openrouter/free' && provider.base_url === 'https://openrouter.ai/api/v1') {
                request.reasoning = { effort: 'none' };
            }
            return call('/chat/completions', request, data => {
                const choice = Array.isArray(data?.choices) ? data.choices[0] : undefined;
                const input_tokens = tokens(data?.usage?.prompt_tokens);
                const output_tokens = tokens(data?.usage?.completion_tokens);
                const usage = {
                    input_tokens, output_tokens, total_tokens: tokens(data?.usage?.total_tokens),
                    estimated_cost: estimateCost(provider, input_tokens, output_tokens),
                };
                const providerError = data?.error ?? choice?.error;
                if (providerError || choice?.finish_reason === 'error') {
                    const code = String(providerError?.code ?? '');
                    const error = code === '401' || code === '403' ? 'API key rejected or lacks permission.'
                        : code === '402' ? 'Insufficient provider credits.'
                        : code === '429' ? 'Provider or model rate limit reached. Retry later.'
                        : code === '404' ? 'Model unavailable. Check the model ID or try another model.'
                        : 'Model failed to generate a reply. Retry or try another model.';
                    return { ...usage, ok: false, auth_status: code === '401' || code === '403' ? 'rejected' : 'unverified',
                        error_code: 'provider_generation_failed', error };
                }
                const invalid = error => ({ ...usage, ok: false, auth_status: 'unverified',
                    error_code: 'invalid_completion_structure', error });
                if (!choice || typeof choice !== 'object') return invalid('Chat completion JSON did not contain a choice.');
                if (choice.delta || data.object === 'chat.completion.chunk') return invalid('Provider returned a streaming completion chunk despite stream: false.');
                const message = choice.message;
                if (!message || typeof message !== 'object' || Array.isArray(message) ||
                    (message.role != null && message.role !== 'assistant')) return invalid('Chat completion choice did not contain an assistant message.');
                if (choice.finish_reason != null && typeof choice.finish_reason !== 'string') {
                    return invalid('Chat completion finish_reason was not a string or null.');
                }
                let text = message.content;
                if (Array.isArray(text)) {
                    if (!text.every(part => part?.type === 'text' && typeof part.text === 'string')) {
                        return invalid('Assistant content contained an unsupported or malformed text part.');
                    }
                    text = text.map(part => part.text).join('');
                } else if (!Object.hasOwn(message, 'content') || (text !== null && typeof text !== 'string')) {
                    return invalid('Assistant message.content was missing or had an unsupported type.');
                }
                if (!text?.trim()) return { ...usage, ok: false, error_code: 'empty_completion',
                    error: choice.finish_reason === 'length'
                        ? 'Model reached the output token limit without returning text. Increase the limit or try another model.'
                        : 'Model returned no visible text. Retry or try another model.' };
                return {
                    ...usage, text, model: typeof data.model === 'string' && modelPattern.test(data.model) ? data.model : model,
                    finish_reason: choice.finish_reason ?? null,
                };
            });
        },
    };
}
