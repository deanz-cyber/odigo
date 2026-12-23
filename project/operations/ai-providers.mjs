import { randomUUID } from 'node:crypto';
import { estimateCost, modelPattern, providerAdapter, providerUrl } from './ai-adapter.mjs';
import { encryptCredential, masterKey, secretPattern } from './ai-credentials.mjs';

export function migrateAiProviders(db) {
    db.exec(`
        CREATE TABLE odigo_ai_providers (
            id TEXT PRIMARY KEY, name TEXT NOT NULL, adapter_type TEXT NOT NULL CHECK(adapter_type='openai_compatible'),
            base_url TEXT NOT NULL, secret_reference TEXT, default_model TEXT,
            enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
            archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1)),
            timeout_ms INTEGER NOT NULL, max_concurrent_requests INTEGER NOT NULL,
            input_price_per_million REAL, output_price_per_million REAL,
            models_json TEXT NOT NULL DEFAULT '[]' CHECK(json_type(models_json)='array'), models_checked_at INTEGER,
            last_check_at INTEGER, last_check_status TEXT, last_check_latency_ms INTEGER,
            revision INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
        ) STRICT;
        CREATE TABLE odigo_ai_settings (
            id INTEGER PRIMARY KEY CHECK(id=1),
            default_provider_id TEXT REFERENCES odigo_ai_providers(id),
            fallback_provider_id TEXT REFERENCES odigo_ai_providers(id),
            config TEXT NOT NULL CHECK(json_type(config)='object'),
            revision INTEGER NOT NULL DEFAULT 1
        ) STRICT;
        INSERT INTO odigo_ai_settings (id, config) VALUES (1, '{}');
        CREATE TABLE odigo_ai_usage (
            id TEXT PRIMARY KEY, provider_id TEXT NOT NULL REFERENCES odigo_ai_providers(id),
            model TEXT, bot_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
            category TEXT NOT NULL, created_at INTEGER NOT NULL, completed_at INTEGER, expires_at INTEGER NOT NULL,
            reserved_micros INTEGER, cost_micros INTEGER, input_tokens INTEGER, output_tokens INTEGER,
            duration_ms INTEGER, status TEXT NOT NULL
        ) STRICT;
        CREATE INDEX odigo_ai_usage_period ON odigo_ai_usage(created_at);
        CREATE INDEX odigo_ai_usage_pending ON odigo_ai_usage(provider_id) WHERE status='reserved';
    `);
}
export function migrateAiCredentials(db) {
    masterKey(true);
    db.exec(`
        ALTER TABLE odigo_ai_providers ADD COLUMN credential_mode TEXT NOT NULL DEFAULT 'database'
            CHECK(credential_mode IN ('database','environment','none'));
        ALTER TABLE odigo_ai_providers ADD COLUMN credential_ciphertext BLOB;
        ALTER TABLE odigo_ai_providers ADD COLUMN credential_nonce BLOB;
        ALTER TABLE odigo_ai_providers ADD COLUMN credential_tag BLOB;
        ALTER TABLE odigo_ai_providers ADD COLUMN credential_version INTEGER;
        ALTER TABLE odigo_ai_providers ADD COLUMN last_success_at INTEGER;
        UPDATE odigo_ai_providers SET credential_mode='environment' WHERE secret_reference IS NOT NULL;
        UPDATE odigo_ai_providers SET credential_mode='none' WHERE secret_reference IS NULL
            AND (base_url GLOB 'http*://localhost/*' OR base_url GLOB 'http*://localhost:*'
                OR base_url GLOB 'http*://127.0.0.1/*' OR base_url GLOB 'http*://127.0.0.1:*'
                OR base_url IN ('http://localhost','https://localhost','http://127.0.0.1','https://127.0.0.1'));
        UPDATE odigo_ai_providers SET last_success_at=max(coalesce(models_checked_at,0),
            CASE WHEN last_check_status='success' THEN coalesce(last_check_at,0) ELSE 0 END);
    `);
    const endpoint = 'https://openrouter.ai/api/v1';
    const provider = db.prepare(`SELECT id, base_url FROM odigo_ai_providers
        WHERE archived=0 AND (lower(trim(name))='openrouter' OR base_url=?)
        ORDER BY base_url=? DESC, created_at, id LIMIT 1`).get(endpoint, endpoint);
    if (!provider) return;
    db.prepare(`UPDATE odigo_ai_providers SET name='OpenRouter', base_url=?, default_model='openrouter/free',
        enabled=1, timeout_ms=60000, max_concurrent_requests=1, input_price_per_million=0,
        output_price_per_million=0, updated_at=?, revision=revision+1,
        credential_mode=CASE WHEN base_url=? AND secret_reference IS NOT NULL THEN 'environment' ELSE 'database' END,
        secret_reference=CASE WHEN base_url=? THEN secret_reference ELSE NULL END,
        models_json='[]', models_checked_at=NULL, last_check_at=NULL, last_check_status=NULL,
        last_check_latency_ms=NULL, last_success_at=NULL WHERE id=?`)
        .run(endpoint, Date.now(), endpoint, endpoint, provider.id);
    db.prepare(`UPDATE odigo_ai_settings SET default_provider_id=?, revision=revision+1
        WHERE id=1 AND default_provider_id IS NULL AND fallback_provider_id IS NOT ?`).run(provider.id, provider.id);
}

const defaults = {
    global_enabled: false, default_model: null, temperature: 0.7, maximum_output_tokens: 512,
    context_token_limit: 8192, recent_context_messages: 16, maximum_concurrent_requests: 2, request_timeout_ms: 30000,
    daily_budget: null, monthly_budget: null, global_system_prompt: '', fallback_enabled: false,
    takeover_idle_minutes: 15,
};
const settingsRules = {
    global_enabled: { type: 'boolean' }, default_model: { type: 'model' }, temperature: { min: 0, max: 2, fractional: true },
    maximum_output_tokens: { min: 1, max: 131072 }, context_token_limit: { min: 1, max: 2000000 },
    recent_context_messages: { min: 1, max: 100 },
    takeover_idle_minutes: { min: 1, max: 1440 },
    maximum_concurrent_requests: { min: 1, max: 100 }, request_timeout_ms: { min: 1000, max: 120000 },
    daily_budget: { min: 0, max: 1000000, fractional: true, nullable: true },
    monthly_budget: { min: 0, max: 1000000, fractional: true, nullable: true },
    global_system_prompt: { type: 'text', max: 12000 }, fallback_enabled: { type: 'boolean' },
};
const providerRules = {
    name: { type: 'text', max: 80 }, enabled: { type: 'boolean' }, default_model: { type: 'model' },
    timeout_ms: { min: 1000, max: 120000 }, max_concurrent_requests: { min: 1, max: 100 },
    input_price_per_million: { min: 0, max: 1000000, fractional: true, nullable: true },
    output_price_per_million: { min: 0, max: 1000000, fractional: true, nullable: true },
};
function valid(rule, value) {
    if (rule.type === 'boolean') return typeof value === 'boolean';
    if (rule.type === 'text') return typeof value === 'string' && value.length <= rule.max && !value.includes('\0');
    if (rule.type === 'model') return value === null || (typeof value === 'string' && modelPattern.test(value));
    return (rule.nullable && value === null) || (Number.isFinite(value) &&
        (rule.fractional || Number.isSafeInteger(value)) && value >= rule.min && value <= rule.max);
}
const validFields = (rules, values) => Object.entries(rules).every(([key, rule]) => valid(rule, values[key]));
function micros(value) {
    const amount = Math.ceil(value * 1e6);
    return value != null && Number.isSafeInteger(amount) && amount >= 0 ? amount : null;
}
const result = (status, data) => ({ status, data });
const bad = error => result(400, { error });

export function openAiProviders(db, transaction, role, audit) {
    const find = db.prepare('SELECT * FROM odigo_ai_providers WHERE id=?');
    const loadSettings = db.prepare('SELECT * FROM odigo_ai_settings WHERE id=1');
    const read = id => typeof id === 'string' && id.length <= 36 ? find.get(id) : undefined;
    const available = provider => provider && provider.enabled === 1 && provider.archived === 0;
    function settings() {
        const { config, ...row } = loadSettings.get();
        return { ...defaults, ...JSON.parse(config), ...row };
    }
    function visible(provider, defaultId) {
        const { secret_reference, credential_ciphertext, credential_nonce, credential_tag,
            credential_version, models_json, ...info } = provider;
        return { ...info, is_default: provider.id === defaultId, models: JSON.parse(models_json),
            secret_configured: Boolean(credential_ciphertext || (secret_reference && process.env[secret_reference])) };
    }
    function overview() {
        const global = settings();
        return { settings: global, providers: db.prepare('SELECT * FROM odigo_ai_providers ORDER BY archived, name, id').all()
            .map(provider => visible(provider, global.default_provider_id)) };
    }
    function options() {
        return overview().providers.filter(available).map(({ id, name, models, default_model }) => ({ id, name, models, default_model }));
    }
    function resolveProviderForBot(id, { ignoreBotState = false, overrides: candidate, allowFallback = true } = {}) {
        if (typeof id !== 'string') return null;
        const bot = db.prepare(`SELECT b.ai_enabled, b.management_active, b.ai_overrides FROM odigo_bot_profiles b
            JOIN accounts a ON a.id=b.account_id WHERE a.id=? AND a.account_type='bot' AND (? OR a.disabled=0)`).get(id, Number(ignoreBotState));
        const global = settings();
        if (!global.global_enabled || !bot || (!ignoreBotState && (!bot.ai_enabled || !bot.management_active))) return null;
        const overrides = candidate ?? JSON.parse(bot.ai_overrides);
        const inherited = overrides.inherit_global !== false;
        const explicit = read(overrides.provider_id);
        const selected = overrides.provider_id ? explicit : inherited ? read(global.default_provider_id) : null;
        const fallback = allowFallback && global.fallback_enabled ? read(global.fallback_provider_id) : null;
        const provider = available(selected) ? selected : available(fallback) ? fallback : null;
        if (!provider) return null;
        const model = (provider === selected ? overrides.model : null)
            ?? (inherited && provider.id === global.default_provider_id ? global.default_model : null) ?? provider.default_model;
        if (!model) return null;
        const context_token_limit = overrides.context_token_limit ?? (inherited ? global.context_token_limit : defaults.context_token_limit);
        const outputLimit = overrides.max_output_tokens ?? (inherited ? global.maximum_output_tokens : defaults.maximum_output_tokens);
        return { provider: { ...provider, timeout_ms: Math.min(provider.timeout_ms, global.request_timeout_ms) }, model,
            temperature: overrides.temperature ?? (inherited ? global.temperature : defaults.temperature),
            maximum_output_tokens: Math.min(outputLimit, context_token_limit), context_token_limit,
            daily_cost_limit: overrides.daily_cost_limit ?? null, system_prompt: global.global_system_prompt,
            settings_revision: global.revision };
    }

    const insertUsage = db.prepare(`INSERT INTO odigo_ai_usage
        (id, provider_id, model, bot_id, category, created_at, expires_at, reserved_micros, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'reserved')`);
    const summarize = db.prepare(`SELECT
        COALESCE(sum(CASE WHEN status='reserved' THEN reserved_micros ELSE cost_micros END),0) AS spent,
        count(*) FILTER (WHERE CASE WHEN status='reserved' THEN reserved_micros ELSE cost_micros END IS NULL) AS unknown
        FROM odigo_ai_usage WHERE (status='reserved' OR completed_at>=?)
        AND category<>'model_discovery' AND (? IS NULL OR bot_id=?)`);
    function budget({ providerId, botId = null, category, inputTokenCeiling, outputTokenCeiling }) {
        const global = settings();
        const provider = read(providerId);
        if (!available(provider)) return { error: 'Provider is disabled or archived.' };
        if (!['model_discovery', 'generation_check', 'bot_generation'].includes(category)) return { error: 'Invalid request category.' };
        const bot = category === 'bot_generation' ? resolveProviderForBot(botId) : null;
        if (category === 'bot_generation' && bot?.provider.id !== providerId) return { error: 'Bot AI or provider is unavailable.' };
        if (category !== 'model_discovery' && ![inputTokenCeiling, outputTokenCeiling].every(value =>
            Number.isSafeInteger(value) && value >= 0 && value <= 2000000)) {
            return { error: 'Invalid token ceilings.' };
        }
        const maximumCost = category === 'model_discovery' ? 0 : estimateCost(provider, inputTokenCeiling, outputTokenCeiling);
        const counts = db.prepare(`SELECT count(*) AS total, count(*) FILTER (WHERE provider_id=?) AS provider
            FROM odigo_ai_usage WHERE status='reserved' AND expires_at>?`).get(providerId, Date.now());
        if (counts.total >= global.maximum_concurrent_requests || counts.provider >= provider.max_concurrent_requests) {
            return { error: 'AI request concurrency limit reached.' };
        }
        if (category === 'model_discovery') return { maximumCost };
        const date = new Date();
        const day = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
        const month = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
        for (const [limit, period, owner] of [[global.daily_budget, day, null], [global.monthly_budget, month, null],
            [bot?.daily_cost_limit ?? null, day, botId]]) {
            if (limit === null) continue;
            const { spent, unknown } = summarize.get(period, owner, owner);
            if (unknown || maximumCost === null) return { error: 'Cannot verify budget with unknown pricing or usage.' };
            if (spent + micros(maximumCost) > Math.floor(limit * 1e6)) return { error: 'AI budget exceeded.' };
        }
        return { maximumCost };
    }
    const expire = db.prepare(`UPDATE odigo_ai_usage SET status='expired', completed_at=expires_at,
        cost_micros=CASE WHEN category='bot_generation' THEN reserved_micros ELSE cost_micros END
        WHERE status='reserved' AND expires_at<=?`);
    const checkBudget = request => budget(request).error ?? null;
    function reserveWithinTransaction(request) {
        const now = Date.now();
        expire.run(now);
        const { error, maximumCost } = budget(request);
        if (error) return { error };
        const id = randomUUID();
        insertUsage.run(id, request.providerId, request.model ?? null, request.botId ?? null,
            request.category, now, now + 5 * 60000, micros(maximumCost));
        return { id };
    }
    const reserveUsage = request => transaction(() => reserveWithinTransaction(request));
    const settle = db.prepare(`UPDATE odigo_ai_usage SET completed_at=?,
        cost_micros=CASE WHEN ? AND category='bot_generation' THEN COALESCE(?,reserved_micros) WHEN category='bot_generation' THEN 0 ELSE ? END,
        input_tokens=?, output_tokens=?,
        duration_ms=?, status=? WHERE id=? AND status IN ('reserved','expired')`);
    function settleUsage(id, { estimated_cost, input_tokens, output_tokens, latency_ms, ok, retry_safe, http_status }) {
        const cost = micros(estimated_cost);
        const mayBill = ok || (!retry_safe && ![400, 401, 403, 404, 429].includes(http_status));
        settle.run(Date.now(), Number(mayBill), cost, cost, input_tokens ?? null, output_tokens ?? null,
            latency_ms ?? null, ok ? 'succeeded' : 'failed', id);
    }

    const delivered = db.prepare("UPDATE odigo_ai_usage SET status='delivered' WHERE id=? AND status='succeeded'");

    function updateSettings(body) {
        const current = settings();
        body = { recent_context_messages: current.recent_context_messages, takeover_idle_minutes: current.takeover_idle_minutes, ...body };
        const { default_provider_id, fallback_provider_id, revision } = body;
        if (revision !== settings().revision) return result(409, { error: 'Reload settings before saving.' });
        if (!validFields(settingsRules, body) || body.maximum_output_tokens > body.context_token_limit ||
            (default_provider_id !== null && !available(read(default_provider_id))) ||
            (fallback_provider_id !== null && (!available(read(fallback_provider_id)) || fallback_provider_id === default_provider_id)) ||
            (body.fallback_enabled && fallback_provider_id === null)) return bad('Check global AI settings and provider selection.');
        const config = Object.fromEntries(Object.keys(settingsRules).map(key => [key, body[key]]));
        db.prepare('UPDATE odigo_ai_settings SET default_provider_id=?, fallback_provider_id=?, config=?, revision=revision+1 WHERE id=1')
            .run(default_provider_id, fallback_provider_id, JSON.stringify(config));
        return result(200, overview());
    }
    function saveProvider(body, existing) {
        if (!validFields(providerRules, body) || !body.name.trim()) return bad('Check the provider name and settings.');
        let endpoint;
        try { endpoint = providerUrl(body.base_url); } catch { return bad('Invalid or unapproved provider URL.'); }
        if (existing && body.revision !== existing.revision) return result(409, { error: 'Reload provider before saving.' });
        if (existing?.archived) return bad('Archived providers cannot be edited.');
        const { credential_action: action } = body;
        if (!['keep', 'replace', 'remove'].includes(action)) return bad('Invalid credential action.');
        const oldMode = existing?.credential_mode ?? 'database';
        const mode = body.credential_mode ?? (action === 'replace' ? 'environment' : oldMode);
        if (!['database', 'environment', 'none'].includes(mode)) return bad('Invalid credential storage mode.');
        if (mode === 'none' && !endpoint.local) return bad('No authentication is allowed only for approved local providers.');
        if (action === 'remove' && body.confirm_remove !== true) return bad('Confirm credential removal.');
        if (body.api_key !== undefined && (typeof body.api_key !== 'string' ||
            (body.api_key !== '' && !/^[!-~]{1,4096}$/.test(body.api_key)))) return bad('Enter a valid API key without spaces.');
        const replacing = action === 'replace' && (mode === 'database' ? Boolean(body.api_key) : mode === 'environment');
        const hasCredential = Boolean(existing?.secret_reference || existing?.credential_ciphertext);
        const changed = existing && endpoint.url !== existing.base_url;
        if (hasCredential && (changed || mode !== oldMode) && !replacing && action !== 'remove') {
            return bad('Replace or explicitly remove the credential before changing its endpoint or storage mode.');
        }
        let reference = mode === 'environment' && action !== 'remove' ? existing?.secret_reference ?? null : null;
        if (replacing && mode === 'environment') {
            if (typeof body.secret_reference !== 'string' || !secretPattern.test(body.secret_reference)) return bad('Invalid environment secret reference.');
            if (changed && body.secret_reference === reference) return bad('Use a new credential reference for the changed endpoint.');
            reference = body.secret_reference;
        }
        const global = settings();
        if (existing && !body.enabled && [global.default_provider_id, global.fallback_provider_id].includes(existing.id)) {
            return bad('Remove this provider from Global AI Settings first.');
        }
        const id = existing?.id ?? randomUUID();
        let encrypted;
        if (replacing && mode === 'database') {
            const hasEncrypted = db.prepare('SELECT 1 FROM odigo_ai_providers WHERE credential_ciphertext IS NOT NULL LIMIT 1').get();
            try { encrypted = encryptCredential(masterKey(!hasEncrypted), id, endpoint.url, body.api_key); }
            catch (error) { return result(409, { error: error.message }); }
        }
        const now = Date.now();
        db.prepare(`INSERT INTO odigo_ai_providers (id, name, adapter_type, base_url, secret_reference, default_model, enabled,
            timeout_ms, max_concurrent_requests, input_price_per_million, output_price_per_million, created_at, updated_at)
            VALUES (?, ?, 'openai_compatible', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET name=excluded.name, base_url=excluded.base_url, secret_reference=excluded.secret_reference,
            default_model=excluded.default_model, enabled=excluded.enabled, timeout_ms=excluded.timeout_ms,
            max_concurrent_requests=excluded.max_concurrent_requests, input_price_per_million=excluded.input_price_per_million,
            output_price_per_million=excluded.output_price_per_million, updated_at=excluded.updated_at, revision=revision+1`)
            .run(id, body.name.trim(), endpoint.url, reference, body.default_model, Number(body.enabled), body.timeout_ms,
                body.max_concurrent_requests, body.input_price_per_million, body.output_price_per_million, now, now);
        db.prepare('UPDATE odigo_ai_providers SET credential_mode=? WHERE id=?').run(mode, id);
        if (encrypted || action === 'remove' || mode !== oldMode) db.prepare(`UPDATE odigo_ai_providers
            SET credential_ciphertext=?, credential_nonce=?, credential_tag=?, credential_version=? WHERE id=?`)
            .run(encrypted?.ciphertext ?? null, encrypted?.nonce ?? null, encrypted?.tag ?? null, encrypted?.version ?? null, id);
        if (changed || replacing || action === 'remove' || mode !== oldMode) db.prepare(`UPDATE odigo_ai_providers SET models_json='[]',
            models_checked_at=NULL, last_check_at=NULL, last_check_status=NULL, last_check_latency_ms=NULL,
            last_success_at=NULL WHERE id=?`).run(id);
        return result(existing ? 200 : 201, visible(read(id), global.default_provider_id));
    }
    async function check(actor, body, provider) {
        if (!available(provider)) return bad('Enable the provider before checking.');
        const global = settings();
        const generate = body.action === 'generation_check';
        const model = generate ? (body.model || provider.default_model) : null;
        if (generate && (typeof model !== 'string' || !modelPattern.test(model))) return bad('Enter a valid check model.');
        // The free router can select reasoning models whose hidden tokens share the output limit.
        const checkOutputLimit = provider.base_url === 'https://openrouter.ai/api/v1' && model === 'openrouter/free' ? 256 : 32;
        const request = { providerId: provider.id, model, category: generate ? 'generation_check' : 'model_discovery',
            inputTokenCeiling: 1024, outputTokenCeiling: checkOutputLimit };
        const reservation = reserveUsage(request);
        if (reservation.error) return result(409, reservation);
        audit.run(Date.now(), actor, 'ai.' + body.action, provider.id, '{}');
        let outcome;
        try {
            const adapter = providerAdapter({ ...provider, timeout_ms: Math.min(provider.timeout_ms, global.request_timeout_ms) });
            outcome = generate ? await adapter.generateResponse({ model, temperature: 0, maximum_output_tokens: checkOutputLimit,
                messages: [{ role: 'user', content: 'Reply with OK.' }] }) : await adapter.checkConnection();
        } finally {
            settleUsage(reservation.id, generate ? outcome ?? {} : { ...outcome, estimated_cost: 0 });
        }
        const { text, ...summary } = outcome;
        transaction(() => {
            const now = Date.now();
            db.prepare(`UPDATE odigo_ai_providers SET last_check_at=?, last_check_status=?, last_check_latency_ms=?,
                last_success_at=CASE WHEN ? THEN ? ELSE last_success_at END WHERE id=? AND revision=?`)
                .run(now, outcome.ok ? 'success' : 'failure', outcome.latency_ms, Number(outcome.ok), now, provider.id, provider.revision);
            if (outcome.ok && !generate) db.prepare('UPDATE odigo_ai_providers SET models_json=?, models_checked_at=? WHERE id=? AND revision=?')
                .run(JSON.stringify(outcome.models), now, provider.id, provider.revision);
        });
        return result(200, { ...summary, secret_configured: visible(provider).secret_configured,
            ...(generate ? { model: summary.model ?? model } : {}) });
    }
    async function action(actor, body) {
        if (role(actor) !== 'admin') return result(403);
        if (!body || typeof body !== 'object') return bad('Invalid request.');
        if (['check', 'refresh_models', 'generation_check'].includes(body.action)) {
            const provider = read(body.id);
            return provider ? check(actor, body, provider) : result(404);
        }
        return transaction(() => {
            const provider = read(body.id);
            let response;
            if (body.action === 'settings') response = updateSettings(body);
            else if (body.action === 'create') response = saveProvider(body);
            else if (!provider) return result(404);
            else if (body.action === 'edit') response = saveProvider(body, provider);
            else if (body.action === 'default' && available(provider)) {
                const global = settings();
                if (global.fallback_provider_id === provider.id) return bad('Remove the fallback assignment first.');
                if (global.default_provider_id !== provider.id) db.prepare(`UPDATE odigo_ai_settings
                    SET default_provider_id=?, config=json_set(config, '$.default_model', NULL), revision=revision+1
                    WHERE id=1`).run(provider.id);
                response = result(200, overview());
            } else if (body.action === 'archive') {
                const global = settings();
                if ([global.default_provider_id, global.fallback_provider_id].includes(provider.id)) {
                    return bad('Remove this provider from Global AI Settings first.');
                }
                db.prepare('UPDATE odigo_ai_providers SET archived=1, enabled=0, updated_at=?, revision=revision+1 WHERE id=?')
                    .run(Date.now(), provider.id);
                response = result(200, overview());
            } else return bad('Invalid AI administration action.');
            if (response.status < 300) audit.run(Date.now(), actor, 'ai.' + body.action, provider?.id ?? response.data.id ?? null, '{}');
            return response;
        });
    }
    return { overview, action, options, defaultProviderId: () => settings().default_provider_id, providerExists: id => Boolean(read(id)),
        resolveProviderForBot, settings, checkBudget, reserveUsage, reserveWithinTransaction, settleUsage,
        expireUsage: now => expire.run(now), markDelivered: id => delivered.run(id) };
}
