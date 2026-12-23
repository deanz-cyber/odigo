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
        section('AI').prepend(element('label', 'AI enabled', ai), element('p', 'Configuration only. No automated replies or activity.'));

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
        const save = element('button', 'Save');
        const reset = button('Reset unsaved changes', () =>
            edit(dialog, record, metadata, refresh, [...sections].find(([, entry]) => !entry.section.hidden)[0]));
        const close = button('Close', () => dialog.close());
        const actions = element('div', undefined, save, reset, close);
        actions.className = 'actions';
        const title = element('h2', 'Edit ' + profile.name);
        title.id = 'bot-editor-title';
        form.append(title, tabs, ...[...sections.values()].map(entry => entry.section), error, actions);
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
                    const value = key === 'visibility' ? Number(control.value) : control.value;
                    if (value !== profile[key]) nextProfile[key] = value;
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
        const file = element('input');
        file.type = 'file';
        file.accept = '.json,application/json';
        const dialog = element('dialog');
        const conversationDialog = element('dialog');
        conversationDialog.className = 'panel bot-editor';
        conversationDialog.setAttribute('aria-label', 'Bot conversations');
        dialog.className = 'panel bot-editor';
        dialog.setAttribute('aria-labelledby', 'bot-editor-title');
        const { wrap, body } = table(['Name', 'State', 'AI configuration', 'Actions']);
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
            firstPage.hidden = !after;
            nextPage.hidden = !cursor;
            body.replaceChildren();
            if (!data.bots.length) row(body, ['No bots found.', '', '', '']);
            for (const bot of data.bots) {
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
                actions.append(button(bot.archived ? 'Unarchive' : 'Archive', async () => {
                    await post('archive', { id: bot.id, revision: bot.revision, archived: !bot.archived });
                    await load(after);
                }), button('Clone', async () => {
                    const name = window.prompt('Name for the cloned bot');
                    if (name === null) return;
                    await post('clone', { id: bot.id, name });
                    await load();
                }), button('Export JSON', async () => {
                    const document = await post('export', { id: bot.id });
                    const url = URL.createObjectURL(new Blob([JSON.stringify(document, null, 2)], { type: 'application/json' }));
                    const anchor = element('a');
                    anchor.href = url;
                    anchor.download = 'odigo-bot-personality.json';
                    anchor.click();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                }));
                row(body, [bot.name, bot.archived ? 'Archived' : 'Active', bot.ai_enabled ? 'Enabled' : 'Disabled', actions]);
            }
        }
        const management = element('div', undefined, button('Create bot', async () => {
            const name = window.prompt('Display name');
            if (name === null) return;
            await post('create', { profile: { name } });
            await load();
        }), element('label', 'Personality JSON', file), button('Import JSON', async () => {
            const source = file.files[0];
            if (!source || source.size > 128 * 1024) throw new Error('Choose a JSON file no larger than 128 KiB.');
            await post('import', { document: JSON.parse(await source.text()) });
            file.value = '';
            await load();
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
