export function createAiViews({ element, button, api, table, row, inform, run }) {
    const endpoint = 'admin/ai-providers';
    const post = (action, values) => api(endpoint, 'POST', { action, ...values });
    const choices = values => values.map(value => [value.id, value.name]);

    function input(form, label, value, kind = 'text', bounds = {}) {
        const control = element(kind === 'select' ? 'select' : kind === 'textarea' ? 'textarea' : 'input');
        if (kind === 'select') {
            for (const [id, name] of bounds.options) {
                const option = element('option', name);
                option.value = id;
                control.append(option);
            }
        } else if (kind !== 'textarea') control.type = kind;
        if (kind === 'checkbox') control.checked = Boolean(value);
        else control.value = value ?? '';
        if (kind === 'number') Object.assign(control, { min: bounds.min ?? 0, max: bounds.max ?? 1000000, step: bounds.step ?? 'any' });
        if (bounds.required) control.required = true;
        if (bounds.maxLength) control.maxLength = bounds.maxLength;
        form.append(element('label', label, control));
        return control;
    }

    function models(form, control, items, id) {
        const list = element('datalist');
        list.id = id;
        for (const value of items) {
            const option = element('option');
            option.value = value;
            list.append(option);
        }
        control.setAttribute('list', id);
        form.append(list);
        return list;
    }

    function editor(dialog, provider, refresh) {
        const form = element('form');
        form.className = 'bot-fields';
        const title = element('h2', provider ? 'Edit provider' : 'Create provider');
        title.id = 'ai-provider-title';
        const name = input(form, 'Name', provider?.name, 'text', { required: true, maxLength: 80 });
        const base = input(form, 'Base URL', provider?.base_url, 'url', { required: true, maxLength: 400 });
        const model = input(form, 'Default model (manual entry allowed)', provider?.default_model, 'text', { maxLength: 150 });
        models(form, model, provider?.models ?? [], 'ai-provider-model-list');
        const enabled = input(form, 'Enabled', provider?.enabled, 'checkbox');
        const timeout = input(form, 'Timeout (ms)', provider?.timeout_ms ?? 30000, 'number',
            { min: 1000, max: 120000, step: 1, required: true });
        const concurrency = input(form, 'Concurrent requests', provider?.max_concurrent_requests ?? 2, 'number',
            { min: 1, max: 100, step: 1, required: true });
        const priceIn = input(form, 'Input price (USD / million tokens)', provider?.input_price_per_million, 'number');
        const priceOut = input(form, 'Output price (USD / million tokens)', provider?.output_price_per_million, 'number');
        const mode = input(form, 'Credential storage', provider?.credential_mode ?? 'database', 'select', {
            options: [['database', 'Database (encrypted)'], ['environment', 'Environment variable (advanced)'],
                ['none', 'No authentication (approved local providers only)']],
        });
        form.append(element('p', provider?.secret_configured ? 'Credential: •••••••• (configured)' : 'Credential: not configured'));
        const key = input(form, 'API Key', '', 'password', { maxLength: 4096 });
        key.autocomplete = 'new-password';
        const show = input(form, 'Show newly entered key', false, 'checkbox');
        show.addEventListener('change', () => { key.type = show.checked ? 'text' : 'password'; });
        const reference = input(form, 'Server environment reference (ODIGO_AI_KEY_…)', '', 'text', { maxLength: 77 });
        const remove = input(form, 'Remove key on save', false, 'checkbox');
        const save = element('button', 'Save provider');
        function syncCredentialFields() {
            key.parentElement.hidden = show.parentElement.hidden = mode.value !== 'database' || remove.checked;
            reference.parentElement.hidden = mode.value !== 'environment' || remove.checked;
            save.textContent = !remove.checked && (mode.value === 'database' ? key.value : mode.value === 'environment' && reference.value)
                ? (provider?.secret_configured ? 'Replace key and save' : 'Save key and provider') : 'Save provider';
        }
        for (const control of [mode, key, reference, remove]) control.addEventListener('input', syncCredentialFields);
        syncCredentialFields();
        const actions = element('div', undefined, save, button('Close', () => dialog.close()));
        actions.className = 'actions';
        const error = element('p');
        error.setAttribute('role', 'alert');
        form.append(error, actions);
        form.addEventListener('submit', async event => {
            event.preventDefault();
            error.textContent = '';
            if (remove.checked && !window.confirm('Remove the saved provider credential?')) return;
            save.disabled = true;
            try {
                const apiKey = !remove.checked && mode.value === 'database' ? key.value.trim() : undefined;
                const envReference = !remove.checked && mode.value === 'environment' ? reference.value.trim() : undefined;
                key.value = '';
                show.checked = false;
                key.type = 'password';
                syncCredentialFields();
                await post(provider ? 'edit' : 'create', {
                    id: provider?.id, revision: provider?.revision, name: name.value, base_url: base.value,
                    default_model: model.value.trim() || null, enabled: enabled.checked, timeout_ms: timeout.valueAsNumber,
                    max_concurrent_requests: concurrency.valueAsNumber,
                    input_price_per_million: priceIn.value === '' ? null : priceIn.valueAsNumber,
                    output_price_per_million: priceOut.value === '' ? null : priceOut.valueAsNumber,
                    credential_mode: mode.value, credential_action: remove.checked ? 'remove' : apiKey || envReference ? 'replace' : 'keep',
                    confirm_remove: remove.checked, api_key: apiKey, secret_reference: envReference,
                });
            } catch (failure) {
                error.textContent = failure.message;
                return;
            } finally {
                save.disabled = false;
            }
            dialog.close();
            await run(async () => {
                await refresh();
                inform('Provider saved.');
            });
        });
        dialog.replaceChildren(title, form);
        dialog.showModal();
    }

    async function providers() {
        const { wrap, body } = table(['Provider', 'State', 'Default model', 'Key', 'Last check', 'Actions']);
        const dialog = element('dialog');
        dialog.className = 'panel bot-editor';
        dialog.setAttribute('aria-labelledby', 'ai-provider-title');
        const result = element('section');
        result.setAttribute('aria-live', 'polite');
        async function load() {
            const { providers } = await api(endpoint);
            body.replaceChildren();
            if (!providers.length) row(body, ['No providers configured.', '', '', '', '', '']);
            for (const provider of providers) {
                const actions = element('div');
                actions.className = 'actions';
                if (!provider.archived) {
                    actions.append(button('Edit', () => editor(dialog, provider, load)));
                    if (provider.enabled) {
                        if (!provider.is_default) actions.append(button('Set default', async () => {
                            await post('default', { id: provider.id });
                            await load();
                        }));
                        actions.append(button('Check connection', () => check(provider, 'check')),
                            button('Refresh models', () => check(provider, 'refresh_models')),
                            button('Minimal generation check (may cost)', () => {
                                const model = window.prompt('Model for a minimal generation check (may cost)', provider.default_model ?? '');
                                if (model !== null) return check(provider, 'generation_check', model.trim());
                            }));
                    }
                    actions.append(button('Archive', async () => {
                        await post('archive', { id: provider.id });
                        await load();
                    }));
                }
                const state = provider.archived ? 'Archived' : provider.enabled ? 'Enabled' : 'Disabled';
                const checked = provider.last_check_at
                    ? provider.last_check_status + ' · ' + provider.last_check_latency_ms + ' ms · ' + new Date(provider.last_check_at).toLocaleString()
                    : 'Not checked';
                const lastSuccess = provider.last_success_at ? ' · Last success: ' + new Date(provider.last_success_at).toLocaleString() : '';
                row(body, [provider.name, state + (provider.is_default ? ' · Default' : ''), provider.default_model ?? '',
                    provider.secret_configured ? '•••••••• Configured' : provider.credential_mode === 'none' ? 'No authentication' : 'Not configured',
                    checked + lastSuccess, actions]);
            }
        }
        async function check(provider, action, model) {
            const outcome = await post(action, { id: provider.id, model });
            result.replaceChildren(element('h3', outcome.ok ? 'Check succeeded' : 'Check failed'),
                element('p', [outcome.provider, outcome.model, outcome.http_status && 'HTTP ' + outcome.http_status,
                    outcome.latency_ms + ' ms', outcome.error].filter(Boolean).join(' · ')));
            const auth = { accepted: 'accepted', rejected: 'rejected', not_required: 'not required', not_ready: 'not ready' };
            result.append(element('p', 'Credential: ' + (outcome.secret_configured ? 'configured' : 'not configured') +
                ' · Authentication: ' + (auth[outcome.auth_status] ?? 'unverified')));
            if (action === 'generation_check') {
                result.append(element('p', 'Input / output / total tokens: ' +
                    [outcome.input_tokens, outcome.output_tokens, outcome.total_tokens].map(value => value ?? 'unknown').join(' / ') +
                    '; estimated cost: ' + (outcome.estimated_cost == null ? 'unknown' : '$' + outcome.estimated_cost)));
            }
            if (outcome.models) result.append(element('p', 'Available models: ' + (outcome.models.join(', ') || 'none')));
            await load();
        }
        await load();
        return [element('h2', 'Providers'), button('Create provider', () => editor(dialog, null, load)), wrap, result, dialog];
    }

    async function globalAi(isCurrent) {
        const data = await api(endpoint);
        const { settings, providers } = data;
        const form = element('form');
        form.className = 'bot-fields';
        const selectable = providers.filter(provider => provider.enabled && !provider.archived);
        const options = [['', 'None'], ...choices(selectable)];
        const enabled = input(form, 'Master AI switch', settings.global_enabled, 'checkbox');
        const primary = input(form, 'Default provider', settings.default_provider_id, 'select', { options });
        const model = input(form, 'Default model (manual entry allowed)', settings.default_model, 'text', { maxLength: 150 });
        const list = models(form, model, [], 'ai-global-model-list');
        function updateModels() {
            const provider = selectable.find(item => item.id === primary.value);
            list.replaceChildren(...(provider?.models ?? []).map(value => {
                const option = element('option');
                option.value = value;
                return option;
            }));
        }
        primary.addEventListener('change', updateModels);
        updateModels();
        const temperature = input(form, 'Temperature', settings.temperature, 'number', { max: 2, required: true });
        const output = input(form, 'Maximum output tokens', settings.maximum_output_tokens, 'number',
            { min: 1, max: 131072, step: 1, required: true });
        const context = input(form, 'Context token limit', settings.context_token_limit, 'number',
            { min: 1, max: 2000000, step: 1, required: true });
        const recent = input(form, 'Recent context messages', settings.recent_context_messages, 'number',
            { min: 1, max: 100, step: 1, required: true });
        const takeoverIdle = input(form, 'Takeover inactivity (minutes)', settings.takeover_idle_minutes, 'number',
            { min: 1, max: 1440, step: 1, required: true });
        const concurrency = input(form, 'Concurrent requests', settings.maximum_concurrent_requests, 'number',
            { min: 1, max: 100, step: 1, required: true });
        const timeout = input(form, 'Request timeout (ms)', settings.request_timeout_ms, 'number',
            { min: 1000, max: 120000, step: 1, required: true });
        const daily = input(form, 'Daily budget (USD, UTC)', settings.daily_budget, 'number');
        const monthly = input(form, 'Monthly budget (USD, UTC)', settings.monthly_budget, 'number');
        const prompt = input(form, 'Global system instructions', settings.global_system_prompt, 'textarea', { maxLength: 12000 });
        const fallbackOn = input(form, 'Enable fallback', settings.fallback_enabled, 'checkbox');
        const fallback = input(form, 'Fallback provider', settings.fallback_provider_id, 'select', { options });
        const save = element('button', 'Save global AI settings');
        form.append(element('div', undefined, save));
        let revision = settings.revision;
        form.addEventListener('submit', event => {
            event.preventDefault();
            void run(async () => {
                const updated = await post('settings', {
                    revision, global_enabled: enabled.checked, default_provider_id: primary.value || null,
                    default_model: model.value.trim() || null, temperature: temperature.valueAsNumber,
                    maximum_output_tokens: output.valueAsNumber, context_token_limit: context.valueAsNumber,
                    recent_context_messages: recent.valueAsNumber,
                    takeover_idle_minutes: takeoverIdle.valueAsNumber,
                    maximum_concurrent_requests: concurrency.valueAsNumber, request_timeout_ms: timeout.valueAsNumber,
                    daily_budget: daily.value === '' ? null : daily.valueAsNumber,
                    monthly_budget: monthly.value === '' ? null : monthly.valueAsNumber,
                    global_system_prompt: prompt.value, fallback_enabled: fallbackOn.checked, fallback_provider_id: fallback.value || null,
                });
                revision = updated.settings.revision;
                if (isCurrent()) inform('Global AI settings saved.');
            }, save);
        });
        return [element('h2', 'Global AI Settings'), form];
    }
    async function activity() {
        const activityEndpoint = 'admin/ai-activity';
        const conversations = conversationControls({ element, button, api, table, row });
        const panel = element('section');
        const date = timestamp => timestamp == null ? '?' : new Date(timestamp).toLocaleString();
        const update = (action, id) => async () => {
            const data = action ? await api(activityEndpoint, 'POST', { action, id }) : await api(activityEndpoint);
            render(data);
        };
        function render({ paused, counts, jobs, worker, eligibility }) {
            const totals = new Map(counts.map(({ status, total }) => [status, total]));
            const statuses = ['pending', 'retry', 'processing', 'completed', 'failed', 'cancelled'];
            const controls = element('div', undefined,
                button('Refresh', update()),
                button(paused ? 'Resume' : 'Pause', update(paused ? 'resume' : 'pause')),
                button('Clear resolved history', update('clear')));
            const { wrap, body } = table(['Bot', 'Status', 'Provider / model', 'Scheduled', 'Last processing',
                'Latency', 'Input / output tokens', 'Estimated USD', 'Error', 'Action']);
            const display = value => value ?? '?';
            const describe = code => ({
                takeover: 'Administrative takeover is active',
                bot_offline: 'Bot is unavailable under its current status or schedule',
                configuration_unavailable: 'No enabled provider or model is available for this bot',
                provider_configuration: 'Provider credentials or configuration are unavailable',
                dispatch_uncertain: 'Provider dispatch could not be confirmed; not retried automatically',
                eligibility_changed: 'Eligibility changed while the job was queued',
                newer_message: 'A newer conversation message superseded this job',
            })[code] ?? (code ? code.replaceAll('_', ' ') : '—');
            const bots = table(['Bot', 'AI', 'Availability', 'Provider / model', 'Eligibility']);
            for (const bot of eligibility) {
                row(bots.body, [bot.bot, bot.ai_enabled ? 'Enabled' : 'Disabled',
                    bot.available ? 'Available' : 'Unavailable',
                    bot.provider ? `${bot.provider} / ${bot.model} (${bot.inherits ? 'inherits global' : 'custom'}; ${bot.configured ? 'configured' : 'no credential'})` : '—',
                    bot.reason ? describe(bot.reason) : paused ? 'Queue paused' : 'Eligible']);
            }
            for (const job of jobs) {
                const action = ['pending', 'retry'].includes(job.status) ? button('Cancel', update('cancel', job.id))
                    : job.retryable ? button('Retry', update('retry', job.id)) : '?';
                row(body, [job.bot, job.status, [job.provider, job.model].filter(Boolean).join(' / ') || '?',
                    date(job.scheduled_at), date(job.processing_started_at),
                    job.duration_ms == null ? '?' : job.duration_ms + ' ms',
                    `${display(job.input_tokens)} / ${display(job.output_tokens)}`, display(job.estimated_cost),
                    describe(job.error_code), action]);
            }
            panel.replaceChildren(controls,
                element('p', `Worker: ${worker.stalled ? 'Stalled' : worker.running ? 'Running' : 'Stopped'} · Last poll: ${date(worker.last_poll_at)}`),
                ...(worker.last_error ? [element('p', `Last worker error: ${worker.last_error} · ${date(worker.last_error_at)}`)] : []),
                bots.wrap,
                element('p', statuses.map(status => `${status}: ${totals.get(status) ?? 0}`).join(' ? ')), wrap);
        }
        await Promise.all([update()(), conversations.refresh()]);
        return [element('h2', 'AI Activity'), panel, element('h3', 'Conversations'), conversations.panel];
    }
    return { providers, globalAi, activity };
}
export function conversationControls({ element, button, api, table, row }, botId = null) {
    const panel = element('section');
    const endpoint = 'admin/ai-conversations';
    const query = botId ? '?bot=' + encodeURIComponent(botId) : '';
    const date = value => value == null ? '—' : new Date(value).toLocaleString();
    const describe = value => value?.replaceAll('_', ' ') ?? '—';
    async function refresh() {
        const conversations = await api(endpoint + query);
        const { wrap, body } = table(['Bot', 'Peer', 'AI state', 'Takeover owner', 'Expires',
            'Last AI activity', 'Last failure or skip', 'Action']);
        for (const conversation of conversations) {
            const { bot, peer, bot_id, peer_id, reason, owner, expires_at, can_release, last_status,
                last_activity, last_reason } = conversation;
            const change = action => async () => {
                await api(endpoint, 'POST', { action, bot_id, peer_id });
                await refresh();
            };
            const control = owner ? can_release ? button('Return to AI', change('return_to_ai')) : '—'
                : button('Take Over', change('takeover'));
            row(body, [bot, peer, owner ? 'Manual Takeover' : reason ? describe(reason) : 'AI Active',
                owner ?? '—', date(expires_at), last_activity ? `${date(last_activity)} · ${last_status}` : '—',
                describe(last_reason), control]);
        }
        panel.replaceChildren(button('Refresh conversations', refresh),
            conversations.length ? wrap : element('p', 'No bot conversations.'));
    }
    return { panel, refresh };
}
