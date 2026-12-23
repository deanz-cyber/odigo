import { conversationControls } from './ai-panel.js';

export function createBotView({ element, button, api, table, row, impersonate, inform, run }) {
    function select(options, value) {
        const control = element('select');
        for (const [key, label] of options) {
            const option = element('option', label);
            option.value = key;
            control.append(option);
        }
        control.value = value ?? '';
        return control;
    }
    const choices = values => values.map(value => [value, value]);
    const post = (action, data) => api('admin/bots', 'POST', { action, ...data });
    const sectionLabels = {
        profile: 'Public profile', personality_prompt: 'System prompt', identity_settings: 'Identity and biography',
        personality_settings: 'Personality parameters', custom_attributes: 'Custom attributes',
        communication_settings: 'Communication', schedule_settings: 'Availability and schedule', ai_overrides: 'AI generation',
    };
    function sectionPicker(keys = Object.keys(sectionLabels)) {
        const group = element('fieldset', undefined, element('legend', 'Sections'));
        const inputs = keys.map(key => {
            const input = element('input');
            input.type = 'checkbox';
            input.checked = true;
            group.append(element('label', sectionLabels[key], input));
            return [key, input];
        });
        return [group, () => inputs.filter(([, input]) => input.checked).map(([key]) => key)];
    }
    function jsonInput() {
        const input = element('textarea');
        input.rows = 12;
        input.setAttribute('aria-label', 'Personality JSON');
        const file = element('input');
        file.type = 'file';
        file.accept = '.json,application/json';
        async function read(source) {
            if (!source || source.size > 128 * 1024) throw new Error('Choose a JSON file up to 128 KiB.');
            input.value = (await source.text()).replace(/^\uFEFF/, '');
            input.dispatchEvent(new Event('input', { bubbles: true }));
        }
        file.addEventListener('change', () => run(() => read(file.files[0])));
        input.addEventListener('dragover', event => event.preventDefault());
        input.addEventListener('drop', event => {
            event.preventDefault();
            void run(() => read(event.dataTransfer.files[0]));
        });
        return [element('div', undefined, element('label', 'Choose JSON file', file), input), input, () => {
            if (new Blob([input.value]).size > 128 * 1024) throw new Error('JSON is larger than 128 KiB.');
            try { return JSON.parse(input.value.replace(/^\uFEFF/, '')); } catch { throw new Error('Invalid JSON text.'); }
        }];
    }
    function download(name, document) {
        const url = URL.createObjectURL(new Blob([JSON.stringify(document, null, 2)], { type: 'application/json' }));
        const anchor = element('a');
        anchor.href = url;
        anchor.download = 'odigo-' + (name.toLowerCase().replace(/[^\p{L}\d]+/gu, '-') || 'bot') + '-personality-v2.json';
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    function modal(dialog, title, ...content) {
        const heading = element('h2', title);
        heading.id = 'bot-editor-title';
        dialog.replaceChildren(heading, ...content, button('Close', () => dialog.close()));
        if (!dialog.open) dialog.showModal();
    }
    function check(label) {
        const input = element('input');
        input.type = 'checkbox';
        return [element('label', label, input), input];
    }
    async function applyPersonality(dialog, bots, source, refresh) {
        const defaults = source === 'defaults';
        const restore = source === 'restore';
        const useTemplate = source === 'template';
        const [picker, sections] = sectionPicker(defaults ? ['personality_prompt', 'personality_settings',
            'communication_settings', 'schedule_settings', 'ai_overrides'] : undefined);
        const [upload, , document] = jsonInput();
        const [privateLabel, includePrivate] = check('Include private and AI-only attributes');
        includePrivate.checked = useTemplate || restore;
        const modes = select([['fill', 'Fill missing settings only'], ['merge', 'Merge'], ['replace', 'Replace selected sections']], defaults ? 'fill' : restore ? 'replace' : 'merge');
        let sourceControl;
        if (useTemplate || restore) {
            const options = useTemplate ? (await post('library')).templates.map(item => [item.id, item.name]) :
                (await post('history', { id: bots[0].id })).map(item =>
                    [String(item.id), new Date(item.created_at).toLocaleString() + ' · ' + item.operation + ' · ' + item.actor]);
            sourceControl = select([['', 'Select a version'], ...options]);
        }
        const output = element('pre');
        const command = button('Apply previewed changes', async () => {
            command.disabled = true;
            const results = [];
            for (const { request, preview } of pending) {
                try {
                    await post('personality', { ...request, revision: preview.revision, template_revision: preview.template_revision });
                    results.push(request.name + ': ' + (preview.changed ? 'Applied' : 'No changes'));
                } catch (failure) { results.push(request.name + ': ' + failure.message); }
            }
            pending = [];
            output.textContent = results.join('\n');
            await refresh();
        });
        command.disabled = true;
        let pending = [];
        const preview = button('Preview', async () => {
            pending = [];
            command.disabled = true;
            const input = { source, mode: modes.value, sections: sections(), include_private: includePrivate.checked || restore };
            if (sourceControl && !sourceControl.value) throw new Error('Select a version.');
            if (useTemplate) input.template_id = sourceControl.value;
            else if (restore) input.snapshot_id = Number(sourceControl.value);
            else if (!defaults) input.document = document();
            const reports = [];
            for (const bot of bots) {
                const request = { ...input, id: bot.id, name: bot.name };
                try {
                    const result = await post('personality', { ...request, preview: true });
                    pending.push({ request, preview: result });
                    reports.push(bot.name + (result.warning ? '\n' + result.warning : '') + '\n' +
                        result.differences.map(item => item.path + ' (' + item.change + ')' +
                        (item.change === 'preserved' ? '' : ': ' + JSON.stringify(item.before) + ' → ' + JSON.stringify(item.after))).join('\n'));
                } catch (failure) { reports.push(bot.name + ': ' + failure.message); }
            }
            output.textContent = reports.join('\n\n');
            command.disabled = !pending.length;
        });
        modal(dialog, { defaults: 'Apply defaults', template: 'Apply template', restore: 'Restore configuration', import: 'Import JSON' }[source],
            sourceControl ?? (defaults ? element('p', 'Replacing all selected sections resets functional settings. Identity, private attributes, provider bindings and conversations are preserved.') : upload),
            element('label', 'Mode', modes), picker, privateLabel, preview, command, output);
        dialog.addEventListener('input', () => {
            pending = [];
            command.disabled = true;
        }, { signal: closeSignal(dialog) });
    }
    function closeSignal(dialog) {
        const controller = new AbortController();
        dialog.addEventListener('close', () => controller.abort(), { once: true });
        return controller.signal;
    }
    function testAI(dialog, bot) {
        const input = element('textarea');
        input.maxLength = 2000;
        const output = element('pre');
        let history = [];
        let turn = 0;
        modal(dialog, 'Test AI · ' + bot.name, element('label', 'Test message', input),
            button('Validate offline', async () => {
                const data = await post('test_ai', { id: bot.id });
                output.textContent = data.provider + ' · ' + data.model + '\nValidated locally; no request sent.';
            }), button('Send live test', async () => {
                if (!window.confirm('Send a live AI request? The provider may charge for it.')) return;
                const sequence = ++turn;
                const message = input.value;
                const data = await post('test_ai', { id: bot.id, live: true, message, history });
                if (sequence !== turn) return;
                history = [...history, { role: 'user', content: message }, { role: 'assistant', content: data.text.slice(0, 4000) }].slice(-10);
                output.textContent = data.provider + ' · ' + data.model + ' · ' + data.latency_ms + ' ms' +
                    (data.input_tokens != null ? ' · tokens ' + data.input_tokens + ' / ' + (data.output_tokens ?? '—') : '') +
                    '\n\n' + history.map(item => item.role + ': ' + item.content).join('\n\n');
            }), button('Reset test conversation', () => {
                ++turn;
                history = [];
                output.textContent = input.value = '';
            }), output);
    }
    async function createBot(dialog, metadata, refresh, clone) {
        const { templates } = await post('library');
        const method = select([['default', 'Default'], ['blank', 'Blank'], ['template', 'From Template'],
            ['import', 'Import JSON'], ['clone', 'Clone Existing Bot']], clone ? 'clone' : 'default');
        const template = select(templates.map(item => [item.id, item.name]), 'active');
        const [upload, , document] = jsonInput();
        const [picker, sections] = sectionPicker(Object.keys(sectionLabels).filter(key => !['profile', 'identity_settings'].includes(key)));
        const [privateLabel, includePrivate] = check('Copy private and AI-only attributes');
        const source = element('input');
        source.value = clone?.id ?? '';
        const templateLabel = element('label', 'Template', template);
        const cloneOptions = element('div', undefined, element('label', 'Source bot name or ID', source), picker, privateLabel);
        function show() {
            templateLabel.hidden = method.value !== 'template';
            upload.hidden = method.value !== 'import';
            cloneOptions.hidden = method.value !== 'clone';
        }
        show();
        method.addEventListener('change', show);
        modal(dialog, 'Create bot · creation method', element('label', 'Method', method), templateLabel, upload, cloneOptions,
            button('Continue to identity', async () => {
                const creation = { method: method.value };
                if (method.value === 'template') creation.template_id = template.value;
                if (method.value === 'import') creation.document = document();
                if (method.value === 'clone') {
                    const value = source.value.trim();
                    creation.source_id = /^[\da-f-]{36}$/i.test(value) ? value : (await post('resolve', { name: value })).id;
                    creation.sections = sections();
                    creation.include_private = includePrivate.checked;
                }
                const draft = await post('preview_creation', creation);
                edit(dialog, { ...draft, creation, ai_enabled: false }, metadata, refresh);
            }));
    }
    async function manageLibrary(dialog, activeOnly, exported) {
        const { templates } = await post('library');
        const active = templates.find(item => item.id === 'active');
        const choice = select([['', 'New template'], ...templates.map(item => [item.id, item.name])], activeOnly ? 'active' : exported ? '' : 'factory');
        const name = element('input');
        const description = element('input');
        const category = element('input');
        const [upload, input, document] = jsonInput();
        const output = element('pre');
        const selected = () => templates.find(item => item.id === choice.value);
        function populate() {
            const item = selected();
            name.value = item?.name ?? '';
            description.value = item?.description ?? '';
            category.value = item?.category ?? '';
            input.value = JSON.stringify(item?.document ?? exported ?? active.document, null, 2);
            output.textContent = item?.updated_at ? 'Revision ' + item.revision + ' · ' +
                new Date(item.updated_at).toLocaleString() + ' · ' + item.actor : item ? 'Built-in configuration · format v2' : '';
        }
        populate();
        choice.addEventListener('change', populate);
        async function save(id, revision, templateId) {
            await post('save_template', { id, revision, name: name.value, description: description.value,
                category: category.value, ...(templateId ? { template_id: templateId } : { document: document() }) });
            inform('Template saved.');
            await manageLibrary(dialog, activeOnly);
        }
        modal(dialog, activeOnly ? 'Bot Defaults' : 'Personality Templates',
            element('label', 'Template', choice), element('label', 'Name', name), element('label', 'Description', description),
            element('label', 'Category', category), upload, output,
            button('Preview JSON', async () => {
                const data = await post('validate_document', { document: document(), include_private: true });
                output.textContent = JSON.stringify(data, null, 2);
            }),
            button('Save', () => {
                const item = selected();
                if (item && item.revision === undefined) throw new Error('Built-in templates cannot be edited. Save a copy instead.');
                return save(item?.id, item?.revision);
            }),
            button('Save as new template', () => save()),
            button('Set as default', () => save('active', active.revision)),
            button('Restore factory defaults', () => save('active', active.revision, 'factory')),
            button('Export JSON', async () => download(name.value || 'template',
                await post('validate_document', { document: document() }))),
            button('Delete template', async () => {
                const item = selected();
                if (!item || item.id === 'active' || item.revision === undefined) throw new Error('Select a user-created template.');
                if (!window.confirm('Delete ' + item.name + '?')) return;
                await post('delete_template', { id: item.id, revision: item.revision });
                await manageLibrary(dialog, activeOnly);
            }));
    }

    function edit(dialog, record, metadata, refresh, initialTab = 'Identity') {
        const { fields, profileOptions, maxAvatarId, days, attributeLimit, attributeTypes,
            visibilities, botPromptLimit, providers } = metadata;
        const { profile, config } = record;
        const form = element('form');
        form.noValidate = true;
        const tabs = element('nav');
        tabs.setAttribute('aria-label', 'Bot configuration sections');
        const sections = new Map();
        function show(name) {
            for (const [key, { tab, section }] of sections) {
                tab.setAttribute('aria-pressed', String(key === name));
                section.hidden = key !== name;
            }
        }
        for (const name of ['Identity', 'Attributes', 'Personality', 'Prompt', 'Communication', 'Schedule', 'AI']) {
            const section = element('section');
            section.className = 'bot-fields';
            section.setAttribute('aria-label', name);
            const tab = button(name, () => show(name));
            sections.set(name, { tab, section });
            tabs.append(tab);
        }
        function field(section, rule, value) {
            const { label, type, min, max, options, required } = rule;
            let control;
            if (type === 'select') control = select(options, value);
            else if (type === 'boolean') control = select([['', 'Not set'], ['true', 'Yes'], ['false', 'No']], value);
            else {
                control = element(type === 'textarea' ? 'textarea' : 'input');
                const numeric = type === 'integer' || type === 'number';
                if (type !== 'textarea') control.type = numeric ? 'number' : type === 'date' ? 'date' : 'text';
                if (numeric) {
                    control.min = min;
                    control.max = max;
                    control.step = type === 'integer' ? '1' : 'any';
                } else if (max !== undefined) control.maxLength = max;
                control.value = value ?? '';
            }
            control.required = Boolean(required);
            control.setAttribute('aria-label', label);
            section.append(element('label', label, control));
            return control;
        }
        const section = name => sections.get(name).section;
        const configuration = {};
        function settings(tab, key) {
            const controls = Object.entries(fields[key]).map(([name, rule]) => {
                const value = config[key][name];
                if (rule.type === 'provider') {
                    const options = [['', 'No override'], ...providers.map(provider => [provider.id, provider.name])];
                    if (value && !options.some(([id]) => id === value)) options.push([value, 'Unavailable provider']);
                    return [name, rule.type, field(section(tab), { ...rule, type: 'select', options }, value)];
                }
                const options = rule.options && [['', 'Not set'], ...choices(rule.options)];
                return [name, rule.type, field(section(tab), { ...rule, options }, value)];
            });
            configuration[key] = () => Object.fromEntries(controls
                .filter(([, , control]) => control.value !== '')
                .map(([name, type, control]) => [name, type === 'boolean' ? control.value === 'true' :
                    type === 'integer' || type === 'number' ? Number(control.value) : control.value]));
        }

        const identity = section('Identity');
        const name = field(identity, { label: 'Display name', max: 32, required: true }, profile.name);
        const avatar = field(identity, { label: 'Gallery avatar ID', type: 'integer', min: 1, max: maxAvatarId }, profile.avatar_id);
        const profileFields = Object.entries(profileOptions).map(([key, { label, values }]) => {
            const options = [...new Set([...values, profile[key]])].filter(value => value != null).map(value =>
                [value, key === 'visibility' ? (value === 1 ? 'Visible' : 'Hidden') : value || 'Not specified']);
            return [key, field(identity, { label, type: 'select', options }, profile[key])];
        });
        settings('Identity', 'identity_settings');
        settings('Personality', 'personality_settings');
        settings('Communication', 'communication_settings');
        settings('Schedule', 'schedule_settings');
        settings('AI', 'ai_overrides');
        const providerControl = section('AI').querySelector('select[aria-label="Provider override"]');
        const modelControl = section('AI').querySelector('input[aria-label="Model override"]');
        const suggestions = element('datalist');
        suggestions.id = 'bot-ai-models';
        modelControl.setAttribute('list', suggestions.id);
        function updateModels() {
            const selected = providers.find(provider => provider.id === (providerControl.value || metadata.defaultProviderId));
            const values = new Set([selected?.default_model, ...(selected?.models ?? [])].filter(Boolean));
            suggestions.replaceChildren(...[...values].map(value => {
                const option = element('option');
                option.value = value;
                return option;
            }));
        }
        providerControl.addEventListener('change', updateModels);
        updateModels();
        section('AI').append(suggestions);

        const ai = element('input');
        ai.type = 'checkbox';
        ai.checked = record.ai_enabled;
        ai.disabled = true;
        section('AI').prepend(element('label', 'AI enabled', ai), element('p', 'Change AI activation from the bot list.'));

        const prompt = field(section('Prompt'), { label: 'Personality / system prompt', type: 'textarea', max: botPromptLimit },
            config.personality_prompt);
        prompt.rows = 12;
        const counter = element('output');
        function count() { counter.textContent = prompt.value.length + ' / ' + botPromptLimit; }
        prompt.addEventListener('input', count);
        count();
        section('Prompt').append(counter);

        const attributes = new Map();
        const attributeSection = section('Attributes');
        const attributeList = element('div');
        const add = element('button', 'Add attribute');
        add.type = 'button';
        add.addEventListener('click', () => addAttribute({ type: 'text', visibility: 'private' }));
        attributeSection.append(attributeList, add);
        function addAttribute(attribute) {
            const group = element('fieldset');
            group.className = 'bot-fields';
            const key = field(group, { label: 'Key', max: 40, required: true }, attribute.key);
            key.pattern = '[a-zA-Z][a-zA-Z0-9_.\\-]{0,39}';
            const label = field(group, { label: 'Label', max: 80, required: true }, attribute.label);
            const type = field(group, { label: 'Type', type: 'select', options: choices(attributeTypes) }, attribute.type);
            const visibility = field(group, { label: 'Visibility', type: 'select', options: choices(visibilities) }, attribute.visibility);
            const valueArea = element('div');
            let value;
            function valueField(initial) {
                valueArea.replaceChildren();
                const rules = {
                    text: { max: 500 },
                    number: { type: 'number', min: -1e12, max: 1e12, required: true },
                    boolean: { type: 'select', options: [['false', 'No'], ['true', 'Yes']] },
                    date: { type: 'date', required: true },
                    list: { type: 'textarea', label: 'Value (one item per line)' },
                };
                value = field(valueArea, { label: 'Value', ...rules[type.value] },
                    Array.isArray(initial) ? initial.join('\n') : initial ?? (type.value === 'boolean' ? false : ''));
            }
            valueField(attribute.value);
            type.addEventListener('change', () => valueField());
            group.append(valueArea, button('Remove attribute', () => {
                group.remove();
                attributes.delete(group);
                add.disabled = false;
            }));
            attributes.set(group, () => {
                const values = { number: () => Number(value.value), boolean: () => value.value === 'true',
                    list: () => value.value === '' ? [] : value.value.split('\n') };
                return { key: key.value, label: label.value, type: type.value, visibility: visibility.value,
                    value: values[type.value] ? values[type.value]() : value.value };
            });
            attributeList.append(group);
            add.disabled = attributes.size >= attributeLimit;
        }
        config.custom_attributes.forEach(addAttribute);

        const schedule = section('Schedule');
        schedule.append(element('p', 'Enter ranges as 09:00-12:00, 13:00-17:00. Use 24:00 for midnight at the end of a range.'));
        const scheduleFields = {};
        for (const [key, label] of [['weekly', 'Availability'], ['breaks', 'Breaks']]) {
            const group = element('fieldset', undefined, element('legend', label));
            group.className = 'bot-fields';
            scheduleFields[key] = days.map(day => [day, field(group, { label: day.toUpperCase(), max: 128 },
                (config.schedule_settings[key]?.[day] ?? []).map(range => range.start + '-' + range.end).join(', '))]);
            schedule.append(group);
        }
        const error = element('p');
        error.setAttribute('role', 'alert');
        const save = element('button', record.creation ? 'Review and create' : 'Save');
        const draft = () => JSON.stringify([...form.querySelectorAll('input, select, textarea')]
            .map(control => control.type === 'checkbox' ? control.checked : control.value));
        const allowDiscard = () => draft() === initialDraft || window.confirm('Discard unsaved bot changes?');
        const reset = button('Reset unsaved changes', () => {
            if (allowDiscard()) edit(dialog, record, metadata, refresh, [...sections].find(([, entry]) => !entry.section.hidden)[0]);
        });
        const close = button('Close', () => { if (allowDiscard()) dialog.close(); });
        if (!record.creation) {
            const bot = { id: record.id, name: profile.name };
            for (const [label, open] of [
                ['Templates', () => applyPersonality(dialog, [bot], 'template', refresh)],
                ['History', () => applyPersonality(dialog, [bot], 'restore', refresh)],
                ['Test Chat', () => testAI(dialog, bot)],
            ]) tabs.append(button(label, () => { if (allowDiscard()) return open(); }));
        }
        const actions = element('div', undefined, save, reset, close);
        actions.className = 'actions';
        const title = element('h2', record.creation ? 'Create bot' : 'Edit ' + profile.name);
        title.id = 'bot-editor-title';
        form.append(title, tabs, ...[...sections.values()].map(entry => entry.section), error, actions);
        const initialDraft = draft();
        dialog.oncancel = event => {
            if (form.isConnected && !allowDiscard()) event.preventDefault();
        };
        dialog.replaceChildren(form);
        show(initialTab);

        form.addEventListener('submit', async event => {
            event.preventDefault();
            for (const [tab, { section: panel }] of sections) {
                const invalid = panel.querySelector(':invalid');
                if (invalid) {
                    show(tab);
                    invalid.reportValidity();
                    return;
                }
            }
            error.textContent = '';
            save.disabled = reset.disabled = close.disabled = true;
            try {
                const next = Object.fromEntries(Object.entries(configuration).map(([key, read]) => [key, read()]));
                for (const [key, entries] of Object.entries(scheduleFields)) {
                    const ranges = entries.filter(([, control]) => control.value.trim()).map(([day, control]) =>
                        [day, control.value.split(',').map(range => {
                            const match = /^\s*(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})\s*$/.exec(range);
                            if (!match) throw new Error('Invalid schedule range for ' + day.toUpperCase() + '.');
                            return { start: match[1], end: match[2] };
                        })]);
                    if (ranges.length || Object.hasOwn(config.schedule_settings, key)) {
                        next.schedule_settings[key] = Object.fromEntries(ranges);
                    }
                }
                next.personality_prompt = prompt.value;
                next.custom_attributes = [...attributes.values()].map(read => read());
                const nextProfile = { name: name.value, avatar_id: avatar.value === '' ? null : Number(avatar.value) };
                for (const [key, control] of profileFields) {
                    if (control.value === String(profile[key] ?? '')) continue;
                    nextProfile[key] = profileOptions[key].values.find(value => String(value) === control.value);
                }
                if (record.creation) {
                    if (!window.confirm('Create ' + nextProfile.name.trim() + ' with the settings reviewed in this form? AI starts disabled.')) return;
                    await post('create_personality', { ...record.creation, profile: nextProfile, config: next });
                    dialog.close();
                    inform('Bot created.');
                    await refresh();
                    return;
                }
                const updated = await post('save', { id: record.id, revision: record.revision, profile: nextProfile,
                    config: next, ai_enabled: ai.checked });
                const currentTab = [...sections].find(([, entry]) => !entry.section.hidden)[0];
                edit(dialog, updated, metadata, refresh, currentTab);
                inform('Bot configuration saved.');
                await refresh();
            } catch (failure) {
                if (error.isConnected) error.textContent = failure.message;
                else inform(failure.message, true);
            } finally {
                save.disabled = reset.disabled = close.disabled = false;
            }
        });
    }

    return async function bots() {
        const search = element('input');
        search.type = 'search';
        search.maxLength = 100;
        const archive = select([['', 'All states'], ['0', 'Active'], ['1', 'Archived']]);
        const ai = select([['', 'All AI settings'], ['0', 'Disabled'], ['1', 'Enabled']]);
        const filters = element('form', undefined, element('label', 'Name', search), element('label', 'State', archive),
            element('label', 'AI configuration', ai), element('button', 'Search'));
        filters.className = 'actions';
        const dialog = element('dialog');
        const conversationDialog = element('dialog');
        conversationDialog.className = 'panel bot-editor';
        conversationDialog.setAttribute('aria-label', 'Bot conversations');
        dialog.className = 'panel bot-editor';
        dialog.setAttribute('aria-labelledby', 'bot-editor-title');
        const { wrap, body } = table(['Name', 'State', 'AI configuration', 'Actions']);
        let metadata;
        const selection = new Map();
        let cursor;
        let timestamp = 0;
        const firstPage = button('First page', () => load());
        const nextPage = button('Next page', () => load(cursor));
        const paging = element('div', undefined, firstPage, nextPage);
        paging.className = 'actions';

        async function load(after = '') {
            const request = ++timestamp;
            const params = new URLSearchParams({ q: search.value.trim(), archived: archive.value, ai: ai.value, after });
            const data = await api('admin/bots?' + params);
            if (request !== timestamp) return;
            cursor = data.next;
            metadata = data.editor;
            firstPage.hidden = !after;
            nextPage.hidden = !cursor;
            body.replaceChildren();
            if (!data.bots.length) row(body, ['No bots found.', '', '', '']);
            for (const bot of data.bots) {
                if (selection.has(bot.id)) selection.set(bot.id, bot);
                const [selectionLabel, checkbox] = check(bot.name);
                checkbox.checked = selection.has(bot.id);
                checkbox.addEventListener('change', () => {
                    if (checkbox.checked) selection.set(bot.id, bot);
                    else selection.delete(bot.id);
                });
                const actions = element('div');
                actions.className = 'actions';
                actions.append(button('Edit', async () => {
                    const record = await api('admin/bots?id=' + encodeURIComponent(bot.id));
                    if (!dialog.isConnected || dialog.open) return;
                    edit(dialog, record, data.editor, () => load(after));
                    dialog.showModal();
                }));
                if (!bot.archived) actions.append(button('Login as User', () => impersonate(bot.id)),
                    button('Conversations', async () => {
                        const controls = conversationControls({ element, button, api, table, row }, bot.id);
                        await controls.refresh();
                        if (!conversationDialog.isConnected || conversationDialog.open) return;
                        conversationDialog.replaceChildren(element('h2', bot.name + ' conversations'), controls.panel,
                            button('Close', () => conversationDialog.close()));
                        conversationDialog.showModal();
                    }));
                const refresh = () => load(after);
                actions.append(button('Default', () => applyPersonality(dialog, [bot], 'defaults', refresh)),
                    button('Import JSON', () => applyPersonality(dialog, [bot], 'import', refresh)),
                    button('Templates', () => applyPersonality(dialog, [bot], 'template', refresh)),
                    button('Restore', () => applyPersonality(dialog, [bot], 'restore', refresh)),
                    button('Test AI', () => testAI(dialog, bot)),
                    button(bot.active ? 'Deactivate Bot' : 'Activate Bot', async () => {
                        await post('activation', { id: bot.id, revision: bot.revision, enabled: !bot.active });
                        await refresh();
                    }), button(bot.ai_enabled ? 'Disable AI' : 'Enable AI', async () => {
                        await post('ai_enabled', { id: bot.id, revision: bot.revision, enabled: !bot.ai_enabled });
                        await refresh();
                    }),
                    button(bot.archived ? 'Unarchive' : 'Archive', async () => {
                    await post('archive', { id: bot.id, revision: bot.revision, archived: !bot.archived });
                    await load(after);
                }), button('Clone', () => createBot(dialog, data.editor, () => load(), bot)), button('Export JSON', () => {
                    const [picker, sections] = sectionPicker();
                    const [privateLabel, includePrivate] = check('Include private and AI-only attributes');
                    const exportDocument = () => post('portable_export', { id: bot.id, sections: sections(), include_private: includePrivate.checked });
                    modal(dialog, 'Export · ' + bot.name, picker, privateLabel,
                        button('Download JSON', async () => download(bot.name, await exportDocument())),
                        button('Save as template', async () => manageLibrary(dialog, false, await exportDocument())));
                }));
                row(body, [selectionLabel, (bot.archived ? 'Archived' : bot.active ? 'Active' : 'Inactive') + ' · ' + (bot.available ? 'Available' : 'Offline'),
                    element('div', undefined, element('div', (bot.ai_enabled ? 'Enabled' : 'Disabled') + ' · ' + (bot.inherited ? 'Inherited' : 'Override')),
                        element('div', bot.warning ?? (bot.provider + ' / ' + bot.model)),
                        element('small', [bot.template, new Date(bot.updated_at).toLocaleString()].filter(Boolean).join(' · '))), actions]);
            }
        }
        const management = element('div', undefined, button('Create bot', () => createBot(dialog, metadata, load)),
            button('Bot Defaults', () => manageLibrary(dialog, true)), button('Template Library', () => manageLibrary(dialog, false)),
            button('Bulk actions', () => {
                const bots = [...selection.values()];
                if (!bots.length) throw new Error('Select at least one bot.');
                const output = element('pre', bots.map(bot => bot.name + ' · ' + (bot.ai_enabled ? 'AI enabled' : 'AI disabled')).join('\n'));
                async function activation(action, enabled) {
                    const reports = [];
                    for (const bot of bots) {
                        try {
                            await post(action, { id: bot.id, revision: bot.revision, enabled });
                            reports.push(bot.name + ': updated');
                        } catch (failure) { reports.push(bot.name + ': ' + failure.message); }
                    }
                    output.textContent = reports.join('\n');
                    await load();
                }
                modal(dialog, 'Bulk actions · ' + bots.length + ' selected', output,
                    button('Preview defaults', () => applyPersonality(dialog, bots, 'defaults', load)),
                    button('Preview template', () => applyPersonality(dialog, bots, 'template', load)),
                    button('Confirm activation', () => activation('activation', true)),
                    button('Confirm deactivation', () => activation('activation', false)),
                    button('Confirm enabling AI', () => activation('ai_enabled', true)),
                    button('Confirm disabling AI', () => activation('ai_enabled', false)));
            }));
        management.className = 'actions';
        filters.addEventListener('submit', event => {
            event.preventDefault();
            void run(() => load());
        });
        await load();
        return [element('h2', 'AI / Bots'), management, filters, wrap, paging, dialog, conversationDialog];
    };
}
