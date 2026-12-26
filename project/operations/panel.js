import { createAiViews } from './ai-panel.js';
import { createBotView } from './bot-panel.js';

const byId = id => document.getElementById(id);
const login = byId('login');
const dashboard = byId('dashboard');
const content = byId('content');
const status = byId('status');
const logout = byId('logout');
const navigation = byId('navigation');
const buttons = [...navigation.querySelectorAll('[data-view]')];
const sessionKey = 'odigo-admin-session';
if (new URLSearchParams(location.search).get('reauth') === '1') {
    sessionStorage.removeItem(sessionKey);
    history.replaceState(null, '', location.pathname);
}
let token = sessionStorage.getItem(sessionKey);
let account;
let active;
let renderVersion = 0;

function element(tag, text, ...children) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    node.append(...children);
    return node;
}
function button(text, action) {
    const node = element('button', text);
    node.type = 'button';
    node.addEventListener('click', () => run(action, node));
    return node;
}
function inform(message = '', error = false) {
    status.textContent = message;
    status.hidden = !message;
    status.dataset.error = String(error);
}
function signedOut() {
    sessionStorage.removeItem(sessionKey);
    token = undefined;
    account = undefined;
    renderVersion++;
    content.replaceChildren();
    login.hidden = false;
    dashboard.hidden = logout.hidden = true;
}
async function api(path, method = 'GET', body) {
    const response = await fetch('/api/' + path, {
        method, cache: 'no-store',
        headers: {
            ...(token ? { Authorization: 'Bearer ' + token } : {}),
            ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json();
    if (!response.ok) {
        if (response.status === 401 && method !== 'POST') signedOut();
        throw new Error(result.error ?? 'Request failed.');
    }
    return result;
}
async function run(action, control) {
    if (control) control.disabled = true;
    try {
        inform();
        await action();
    } catch (error) {
        inform(error.message, true);
    } finally {
        if (control) control.disabled = false;
    }
}
const date = value => new Date(value).toLocaleString();

function table(headers) {
    const wrap = element('div');
    wrap.className = 'table-scroll';
    const body = element('tbody');
    const columns = headers.map(name => {
        const header = element('th', name);
        header.scope = 'col';
        return header;
    });
    wrap.append(element('table', undefined, element('thead', undefined, element('tr', undefined, ...columns)), body));
    return { wrap, body };
}
function row(body, values) {
    body.append(element('tr', undefined, ...values.map(value =>
        typeof value === 'object' ? element('td', undefined, value) : element('td', String(value)))));
}
async function overview() {
    const { accounts, disabled, activeAccounts, messages, contacts, messagePush, calls } = await api('admin/overview');
    const grid = element('dl');
    grid.className = 'metrics';
    for (const [label, value] of Object.entries({
        Accounts: accounts, 'Disabled accounts': disabled, 'Accounts with active sessions': activeAccounts,
        Messages: messages, Contacts: contacts,
    })) {
        grid.append(element('div', undefined, element('dt', label), element('dd', value.toLocaleString())));
    }
    const content = [element('h2', 'Overview'), grid];
    if (calls) {
        const metrics = element('dl');
        metrics.className = 'metrics';
        for (const [label, value] of Object.entries({
            'Server switch': calls.enabled ? 'On' : 'Off',
            LiveKit: calls.livekitConfigured ? 'Configured' : 'Not configured',
            'Call FCM': calls.firebaseConfigured ? 'Configured' : 'Not configured',
            Active: calls.active, Completed: calls.completed, Missed: calls.missed,
            'Total seconds': Math.round(calls.duration / 1000),
            'Average seconds': Math.round(calls.average / 1000),
        })) metrics.append(element('div', undefined, element('dt', label), element('dd', String(value))));
        const probe = element('button', 'Check LiveKit connection');
        const result = element('p');
        result.setAttribute('role', 'status');
        probe.onclick = async () => {
            probe.disabled = true;
            try { result.textContent = (await api('admin/calls/check', 'POST', {})).status; }
            catch { result.textContent = 'Unable to run LiveKit check'; }
            finally { probe.disabled = false; }
        };
        const configure = element('button', 'Call settings');
        configure.onclick = () => show('settings');
        content.push(element('h2', 'Communication: Voice & Video'), metrics, configure, probe, result);
    }
    if (messagePush) {
        const diagnostics = element('dl');
        diagnostics.className = 'metrics';
        for (const [label, value] of Object.entries({
            'Firebase configuration': messagePush.configured ? 'Configured' : 'Not configured',
            'Registered devices': messagePush.registered, 'Valid registrations': messagePush.valid,
            'Invalid tokens removed': messagePush.invalid, 'Obsolete registrations': messagePush.registered - messagePush.valid,
            'Successful dispatches': messagePush.sent, 'Failed attempts': messagePush.failed,
            Pending: messagePush.pending, Retrying: messagePush.retrying,
            'Last success': messagePush.last_sent ? new Date(messagePush.last_sent).toLocaleString() : 'None',
            'Last error': messagePush.last_error ?? 'None',
        })) {
            diagnostics.append(element('div', undefined, element('dt', label), element('dd', String(value))));
        }
        content.push(element('h2', 'Android message notifications'), diagnostics);
    }
    return content;
}

async function users(version) {
    const form = element('form');
    form.className = 'actions';
    const query = element('input');
    query.type = 'search';
    query.setAttribute('aria-label', 'Name or email');
    query.placeholder = 'Name or email';
    const submit = element('button', 'Search');
    form.append(query, submit);
    const { wrap, body } = table(['Name', 'Email', 'Type', 'Role', 'Status', 'Actions']);
    const title = element('h2', 'Account details');
    title.id = 'account-details-title';
    const fields = element('dl');
    const close = button('Close', () => details.close());
    const editor = element('div');
    const details = element('dialog', undefined, title, fields, editor, close);
    details.id = 'account-details';
    details.className = 'panel account-details';
    details.setAttribute('aria-labelledby', title.id);
    let detailsVersion = 0;
    let cursor;
    let requestVersion = 0;
    const more = button('Next page', async () => load(cursor));
    const previous = button('First page', async () => load());
    async function load(after = '') {
        const call = ++requestVersion;
        const params = new URLSearchParams({ q: query.value.trim(), after });
        const data = await api('admin/users?' + params);
        if (call !== requestVersion || version !== renderVersion) return;
        cursor = data.next;
        more.hidden = !cursor;
        previous.hidden = !after;
        body.replaceChildren();
        if (!data.users.length) row(body, ['No accounts found.', '', '', '', '', '']);
        for (const user of data.users) {
            const actions = element('div');
            actions.className = 'actions';
            const link = element('a', 'Details');
            link.href = '#account-details';
            link.className = 'button';
            link.setAttribute('aria-label', 'Details for ' + user.name);
            link.setAttribute('aria-haspopup', 'dialog');
            link.addEventListener('click', event => {
                event.preventDefault();
                const call = ++detailsVersion;
                void run(async () => {
                    const selected = await api('admin/users?id=' + encodeURIComponent(user.id));
                    if (call !== detailsVersion || version !== renderVersion) return;
                    const values = {
                        Name: selected.name,
                        Email: selected.email ?? '—',
                        Role: selected.role,
                        Status: selected.disabled ? 'Suspended' : 'Active',
                        Type: selected.account_type,
                        'Account ID': selected.id,
                        'Created at': new Date(selected.createdAt).toLocaleString(),
                    };
                    fields.replaceChildren(...Object.entries(values).flatMap(([label, value]) => [
                        element('dt', label), element('dd', value),
                    ]));
                    editor.replaceChildren();
                    if (account.role === 'admin') {
                        const edit = element('form');
                        const original = { ...selected.profile, name: selected.name, email: selected.email };
                        const controls = new Map();
                        function field(key, label, control, value) {
                            control.value = value ?? '';
                            controls.set(key, control);
                            edit.append(element('label', label, control));
                        }
                        for (const key of ['name', 'email', 'avatar_id']) {
                            const control = element('input');
                            control.type = { name: 'text', email: 'email', avatar_id: 'number' }[key];
                            if (key === 'name') {
                                control.required = true;
                                control.maxLength = 32;
                            }
                            if (key === 'avatar_id') {
                                control.min = 1;
                                control.max = selected.maxAvatarId;
                            }
                            field(key, { name: 'Name', email: 'Email', avatar_id: 'Gallery avatar ID' }[key], control, original[key]);
                        }
                        for (const [key, { label, values }] of Object.entries(selected.profileOptions)) {
                            const control = element('select');
                            for (const value of new Set([...values, original[key]])) {
                                const option = element('option', key === 'visibility'
                                    ? (value === 1 ? 'Visible' : 'Hidden') : value || 'Not specified');
                                option.value = value;
                                control.append(option);
                            }
                            field(key, label, control, original[key]);
                        }
                        const password = element('input');
                        password.type = 'password';
                        password.autocomplete = 'new-password';
                        password.maxLength = 128;
                        edit.append(element('label', 'New password (optional)', password));
                        const type = element('select');
                        for (const value of ['human', 'bot']) {
                            const option = element('option', value);
                            option.value = value;
                            option.disabled = value === 'bot' && selected.role !== 'member';
                            type.append(option);
                        }
                        type.value = selected.account_type;
                        edit.append(element('label', 'Account type', type));
                        const error = element('p');
                        error.setAttribute('role', 'alert');
                        const save = element('button', 'Save profile');
                        edit.append(error, save);
                        edit.addEventListener('submit', async event => {
                            event.preventDefault();
                            const profile = {};
                            for (const [key, control] of controls) {
                                let value = control.value;
                                if (key === 'avatar_id' || key === 'visibility') value = value === '' ? null : Number(value);
                                if (key === 'email' && !value) value = null;
                                if (value !== original[key]) profile[key] = value;
                            }
                            const patch = Object.keys(profile).length ? { profile } : {};
                            if (password.value) patch.password = password.value;
                            if (type.value !== selected.account_type) patch.account_type = type.value;
                            if (!Object.keys(patch).length) return details.close();
                            save.disabled = true;
                            error.textContent = '';
                            try {
                                await change(patch);
                                if (call === detailsVersion) details.close();
                            } catch (failure) {
                                error.textContent = failure.message;
                            } finally {
                                save.disabled = false;
                            }
                        });
                        editor.append(edit);
                    }
                    details.showModal();
                });
            });
            actions.append(link);
            if (account.role === 'admin' && !user.disabled) {
                actions.append(button('Login as User', () => impersonate(user.id)));
            }
            async function change(details) {
                await api('admin/users', 'PATCH', { id: user.id, ...details });
                await load(after);
                inform('Account updated.');
            }
            if (user.id !== account.id && (account.role === 'admin' || user.role === 'member')) {
                actions.append(button(user.disabled ? 'Enable' : 'Suspend', () => change({ disabled: !user.disabled })),
                    button('End sessions', () => change({ revoke: true })));
                if (account.role === 'admin' && user.account_type === 'human') {
                    const role = element('select');
                    role.setAttribute('aria-label', 'New role for ' + user.name);
                    for (const type of ['member', 'operator', 'admin']) {
                        const option = element('option', type);
                        option.value = type;
                        role.append(option);
                    }
                    role.value = user.role;
                    actions.append(role, button('Set role', () => change({ role: role.value })));
                }
            }
            row(body, [user.name, user.email ?? '', user.account_type, user.role, user.disabled ? 'Suspended' : 'Active', actions]);
        }
    }
    form.addEventListener('submit', event => {
        event.preventDefault();
        void run(() => load(), submit);
    });
    await load();
    const paging = element('div', undefined, previous, more);
    paging.className = 'actions';
    return [element('h2', 'Accounts'), form, wrap, paging, details];
}

async function settings() {
    const config = await api('admin/settings');
    const form = element('form');
    form.className = 'settings';
    const controls = new Map();
    const submit = element('button', 'Save settings');
    submit.className = 'primary';
    for (const [key, definition] of Object.entries(config.definitions)) {
        const value = config.values[key];
        const control = element(definition.maxLength > 120 ? 'textarea' : 'input');
        const label = element('label', definition.label, control);
        switch (typeof value) {
            case 'boolean':
                control.type = 'checkbox';
                control.checked = value;
                label.className = 'toggle';
                break;
            case 'number':
                control.type = 'number';
                control.min = definition.min;
                control.max = definition.max;
                control.value = value;
                control.required = true;
                break;
            default:
                control.maxLength = definition.maxLength;
                control.value = value;
                control.required = !definition.optional;
        }
        controls.set(key, control);
        form.append(label);
    }
    form.append(submit);
    form.addEventListener('submit', event => {
        event.preventDefault();
        void run(async () => {
            const changes = {};
            for (const [key, control] of controls) {
                const value = control.type === 'checkbox' ? control.checked
                    : control.type === 'number' ? control.valueAsNumber : control.value.trim();
                if (value !== config.values[key]) changes[key] = value;
            }
            if (!Object.keys(changes).length) return inform('No changes to save.');
            await api('admin/settings', 'PUT', { revision: config.revision, changes });
            await show('settings');
            inform('Settings saved.');
        }, submit);
    });
    return [element('h2', 'Settings'), form];
}

async function endpoints() {
    const { endpoints: policies } = await api('admin/overview');
    const { wrap, body } = table(['Endpoint', 'Settings']);
    for (const [name, keys] of Object.entries(policies)) row(body, [name, keys.join(', ') || '—']);
    return [element('h2', 'API'), wrap];
}

async function audit() {
    const { wrap, body } = table(['Time', 'Action', 'Actor ID', 'Target ID', 'Changes']);
    let cursor;
    const more = button('Older events', () => load(cursor));
    async function load(before) {
        const result = await api('admin/audit' + (before ? '?before=' + before : ''));
        if (!result.events.length && !before) row(body, ['No events.', '', '', '', '']);
        for (const event of result.events) row(body, [date(event.at), event.action, event.actor,
            event.target ?? '', element('pre', JSON.stringify(event.details, null, 2))]);
        cursor = result.next;
        more.hidden = !cursor;
    }
    await load();
    return [element('h2', 'Audit log'), wrap, more];
}

async function releases(version) {
    const channels = ['stable', 'beta', 'dev'];
    const platforms = ['desktop', 'android', 'web', 'server', 'api'];
    const architectures = ['x64', 'arm64', 'universal', 'all'];
    const statuses = ['draft', 'published', 'withdrawn', 'deprecated'];

    const filterForm = element('form');
    filterForm.className = 'actions';
    const channelSelect = element('select');
    channelSelect.name = 'channel';
    channelSelect.append(new Option('All channels', ''));
    for (const c of channels) channelSelect.append(new Option(c, c));
    const platformSelect = element('select');
    platformSelect.name = 'platform';
    platformSelect.append(new Option('All platforms', ''));
    for (const p of platforms) platformSelect.append(new Option(p, p));
    const archSelect = element('select');
    archSelect.name = 'architecture';
    archSelect.append(new Option('All architectures', ''));
    for (const a of architectures) archSelect.append(new Option(a, a));
    const statusSelect = element('select');
    statusSelect.name = 'status';
    statusSelect.append(new Option('All statuses', ''));
    for (const s of statuses) statusSelect.append(new Option(s, s));
    const filterSubmit = element('button', 'Filter');
    filterForm.append(
        element('label', 'Channel ', channelSelect),
        element('label', 'Platform ', platformSelect),
        element('label', 'Architecture ', archSelect),
        element('label', 'Status ', statusSelect),
        filterSubmit
    );

    const createBtn = button('Create Release', () => showCreateRelease());
    createBtn.className = 'primary';
    const actionsBar = element('div', undefined, createBtn);
    actionsBar.className = 'actions';
    actionsBar.hidden = account.role !== 'admin';
    async function verifyPackage(release, pkg) {
        const desktop = release.platform === 'desktop';
        const path = desktop ? '/downloads/Odigo-Windows.zip' : '/android/app-odigo.apk';
        if ((!desktop && release.platform !== 'android') || release.channel !== (desktop ? 'stable' : 'beta')
            || release.architecture !== (desktop ? 'x64' : 'universal') || pkg.architecture !== release.architecture
            || pkg.url !== 'https://odigo.run.place' + path || pkg.filename !== path.split('/').pop()
            || !/^[a-f0-9]{128}$/.test(pkg.sha512)) throw Error('Unexpected package metadata.');
        inform('Checking the hosted package…');
        const response = await fetch(path, {cache:'no-store',redirect:'error',credentials:'omit'});
        if (!response.ok) throw Error('Upload the package to ' + pkg.url + ' first.');
        const bytes = await response.arrayBuffer();
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-512', bytes));
        if (bytes.byteLength !== pkg.size || Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('') !== pkg.sha512)
            throw Error('Hosted file differs from the build. Check the upload.');
    }
    function importButton(draft) {
        return button(draft ? 'Attach JSON' : 'Import release JSON', () => {
            const file = element('input');
            file.type = 'file';
            file.accept = '.json';
            file.onchange = () => run(async () => {
                if (!file.files.length) return;
                const {release, package:pkg} = JSON.parse(await file.files[0].text());
                const {platform,version,architecture,channel} = release;
                const fields = {platform,version,architecture,channel};
                if (draft && Object.keys(fields).some(k=>draft[k]!==fields[k])) throw Error('Different draft.');
                await verifyPackage(fields,pkg);
                const {id} = draft || await api('admin/releases','POST',fields);
                try {
                    const {filename,url,size,sha512} = pkg;
                    await api('admin/releases/packages?release_id='+id,'POST',{filename,url,size,sha512,architecture});
                } finally { await load(); }
                inform('Package verified. Review the draft before publishing.');
            });
            file.click();
        });
    }
    actionsBar.append(importButton());

    const { wrap, body } = table(['Version', 'Channel', 'Platform', 'Arch', 'Status', 'Rollout %', 'Mandatory', 'Created', 'Actions']);
    let cursor;
    let requestVersion = 0;

    const more = button('Next page', async () => load(cursor));
    const previous = button('First page', async () => load());

    async function load(after = '') {
        const call = ++requestVersion;
        const params = new URLSearchParams();
        const formData = new FormData(filterForm);
        for (const [key, value] of formData) if (value) params.set(key, value);
        if (after) params.set('before', after);

        const data = await api('admin/releases?' + params);
        if (call !== requestVersion || version !== renderVersion) return;
        cursor = data.next;
        more.hidden = !cursor;
        previous.hidden = !after;
        body.replaceChildren();
        if (!data.releases.length) {
            row(body, ['No releases found.', '', '', '', '', '', '', '', '']);
            return;
        }
        for (const release of data.releases) {
            const actions = element('div');
            actions.className = 'actions';
            const detailLink = element('a', 'Details');
            detailLink.href = '#release-details';
            detailLink.className = 'button';
            detailLink.addEventListener('click', event => {
                event.preventDefault();
                void run(async () => showReleaseDetails(release.id), detailLink);
            });
            actions.append(detailLink);

            if (account.role === 'admin') {
                if (release.status === 'draft') {
                    actions.append(button('Edit', () => showEditRelease(release)), importButton(release),
                        button('Publish', () => publishRelease(release.id)),
                        button('Delete', () => deleteRelease(release.id)));
                } else if (release.status === 'published') {
                    actions.append(button('Withdraw', () => withdrawRelease(release.id)),
                        button('Deprecate', () => deprecateRelease(release.id)));
                } else if (release.status === 'withdrawn') {
                    actions.append(button('Deprecate', () => deprecateRelease(release.id)));
                }
            }

            row(body, [
                release.version,
                release.channel,
                release.platform,
                release.architecture,
                release.status,
                release.rollout_percentage + '%',
                release.mandatory ? 'Yes' : 'No',
                date(release.created_at),
                actions,
            ]);
        }
    }

    filterForm.addEventListener('submit', event => {
        event.preventDefault();
        void run(() => load(), filterSubmit);
    });

    async function publishRelease(id) {
        const release = await api('admin/releases/id?id=' + id);
        if (['desktop','android'].includes(release.platform)) {
            if (!release.packages.length) throw Error('Attach the release JSON first.');
            for (const pkg of release.packages) await verifyPackage(release,pkg);
        }
        if (!confirm('Publish ' + release.platform + ' ' + release.version + '?')) return inform();
        await api('admin/releases/publish?id=' + id, 'POST');
        await load();
        inform('Release published.');
    }
    async function withdrawRelease(id) {
        await api('admin/releases/withdraw?id=' + id, 'POST');
        await load();
        inform('Release withdrawn.');
    }
    async function deprecateRelease(id) {
        await api('admin/releases/deprecate?id=' + id, 'POST');
        await load();
        inform('Release deprecated.');
    }
    async function deleteRelease(id) {
        if (!confirm('Delete this draft release?')) return;
        await api('admin/releases?id=' + id, 'DELETE');
        await load();
        inform('Release deleted.');
    }

    async function showReleaseDetails(id) {
        const data = await api('admin/releases/id?id=' + id);
        const dialog = element('dialog', undefined, element('pre', JSON.stringify(data,null,2)), button('Close',()=>dialog.close()));
        document.body.append(dialog);
        dialog.onclose = () => dialog.remove();
        dialog.showModal();
    }

    async function showCreateRelease() {
        const dialog = createReleaseDialog(null, false);
        dialog.showModal();
    }

    async function showEditRelease(release) {
        const dialog = createReleaseDialog(release, true);
        dialog.showModal();
    }

    function createReleaseDialog(release, isEdit) {
        const title = element('h2', isEdit ? 'Edit Release' : 'Create Release');
        title.id = 'release-dialog-title';
        const form = element('form');
        form.className = 'settings';

        const versionInput = element('input');
        versionInput.name = 'version';
        versionInput.type = 'text';
        versionInput.pattern = '\\d+\\.\\d+\\.\\d+';
        versionInput.required = true;
        versionInput.placeholder = '2.0.0';
        if (isEdit) versionInput.disabled = true;

        const channelSelect = element('select');
        channelSelect.name = 'channel';
        channelSelect.required = true;
        for (const c of channels) channelSelect.append(new Option(c, c));

        const platformSelect = element('select');
        platformSelect.name = 'platform';
        platformSelect.required = true;
        for (const p of platforms) platformSelect.append(new Option(p, p));

        const archSelect = element('select');
        archSelect.name = 'architecture';
        archSelect.required = true;
        for (const a of architectures) archSelect.append(new Option(a, a));

        const minVersionInput = element('input');
        minVersionInput.name = 'minimum_client_version';
        minVersionInput.type = 'text';
        minVersionInput.pattern = '\\d+\\.\\d+\\.\\d+';
        minVersionInput.placeholder = '1.0.0';
        minVersionInput.value = '1.0.0';

        const rolloutInput = element('input');
        rolloutInput.name = 'rollout_percentage';
        rolloutInput.type = 'number';
        rolloutInput.min = '0';
        rolloutInput.max = '100';
        rolloutInput.value = '100';

        const mandatoryCheck = element('input');
        mandatoryCheck.name = 'mandatory';
        mandatoryCheck.type = 'checkbox';

        const notesTextarea = element('textarea');
        notesTextarea.name = 'release_notes';
        notesTextarea.rows = 4;
        notesTextarea.placeholder = 'Release notes (Markdown supported)';

        const fields = [
            { label: 'Version (MAJOR.MINOR.PATCH)*', control: versionInput },
            { label: 'Channel*', control: channelSelect },
            { label: 'Platform*', control: platformSelect },
            { label: 'Architecture*', control: archSelect },
            { label: 'Minimum Client Version', control: minVersionInput },
            { label: 'Rollout Percentage (0-100)', control: rolloutInput },
            { label: 'Mandatory Update', control: element('label', undefined, mandatoryCheck, ' Yes') },
            { label: 'Release Notes', control: notesTextarea },
        ];

        for (const { label, control } of fields) {
            const wrapper = element('label', label, control);
            form.append(wrapper);
        }

        if (release) {
            versionInput.value = release.version;
            channelSelect.value = release.channel;
            platformSelect.value = release.platform;
            archSelect.value = release.architecture;
            minVersionInput.value = release.minimum_client_version;
            rolloutInput.value = release.rollout_percentage;
            mandatoryCheck.checked = Boolean(release.mandatory);
            notesTextarea.value = release.release_notes;
        }

        const submit = element('button', isEdit ? 'Save' : 'Create');
        submit.className = 'primary';
        const cancel = button('Cancel', () => dialogEl.close());
        const btnWrap = element('div', undefined, submit, cancel);
        btnWrap.className = 'actions';
        form.append(btnWrap);

        const close = button('Close', () => dialogEl.close());
        close.hidden = true;
        const dialogEl = element('dialog', undefined, title, form, close);
        document.body.append(dialogEl);
        dialogEl.onclose = () => dialogEl.remove();
        if (isEdit) channelSelect.disabled = platformSelect.disabled = archSelect.disabled = true;
        dialogEl.id = 'release-dialog';
        dialogEl.className = 'panel release-dialog';
        dialogEl.setAttribute('aria-labelledby', title.id);

        form.addEventListener('submit', async event => {
            event.preventDefault();
            try {
            const formData = new FormData(form);
            const data = { mandatory: 0 };
            for (const [key, value] of formData) {
                if (key === 'mandatory') data[key] = 1;
                else if (key === 'rollout_percentage') data[key] = Number(value);
                else data[key] = value.trim();
            }
            if (isEdit) {
                await api('admin/releases?id=' + release.id, 'PATCH', data);
                inform('Release updated.');
            } else {
                await api('admin/releases', 'POST', data);
                inform('Release created.');
            }
            await load();
            dialogEl.close();
            } catch (error) { alert(error.message); }
        });

        return dialogEl;
    }

    await load();
    const paging = element('div', undefined, previous, more);
    paging.className = 'actions';
    return [element('h2', 'Releases'), filterForm, actionsBar, wrap, paging];
}

async function impersonate(id) {
    const tab = window.open('', '_blank');
    if (!tab) throw new Error('Allow pop-ups to sign in as this account.');
    try {
        tab.opener = null;
        const session = await api('admin/impersonate', 'POST', { id });
        tab.sessionStorage.setItem('radar-session', session.token);
        tab.location.replace('/classic/?manual-login=1');
    } catch (error) {
        tab.close();
        throw error;
    }
}

const bots = createBotView({ element, button, api, table, row, impersonate, inform, run });
const aiViews = createAiViews({ element, button, api, table, row, inform, run });
const views = { overview, users, bots, settings, api: endpoints, audit, releases,
    providers: aiViews.providers, activity: aiViews.activity, globalAi: version => aiViews.globalAi(() => version === renderVersion) };
const aiNavigation = { bots: 'Bots', providers: 'Providers', globalAi: 'Global AI Settings', activity: 'AI Activity' };
async function show(view) {
    const version = ++renderVersion;
    active = view;
    for (const control of buttons) control.setAttribute('aria-pressed', String(control.dataset.view === active ||
        (control.dataset.view === 'bots' && Object.hasOwn(aiNavigation, active))));
    content.replaceChildren(element('p', 'Loading…'));
    const nodes = await views[view](version);
    if (version !== renderVersion) return;
    if (Object.hasOwn(aiNavigation, view)) {
        const subnav = element('nav');
        subnav.setAttribute('aria-label', 'AI administration');
        for (const [key, label] of Object.entries(aiNavigation)) {
            const control = button(label, () => show(key));
            control.setAttribute('aria-pressed', String(view === key));
            subnav.append(control);
        }
        nodes.unshift(subnav);
    }
    content.replaceChildren(...nodes);
}

async function openDashboard() {
    login.hidden = true;
    dashboard.hidden = logout.hidden = false;
    for (const control of buttons) control.hidden = control.hasAttribute('data-admin') && account.role !== 'admin';
    await show('overview');
}

for (const control of buttons) {
    control.addEventListener('click', () => run(() => show(control.dataset.view)));
}
login.addEventListener('submit', event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(login));
    login.reset();
    void run(async () => {
        try {
            ({ token } = await api('login', 'POST', values));
            account = await api('admin/session');
            sessionStorage.setItem(sessionKey, token);
        } catch (error) {
            if (token) await api('logout', 'POST', {}).catch(() => {});
            signedOut();
            throw error;
        }
        await openDashboard();
    }, login.querySelector('button'));
});
logout.addEventListener('click', () => run(async () => {
    try {
        await api('logout', 'POST', {});
    } finally {
        signedOut();
    }
}, logout));

if (token) {
    login.hidden = true;
    void run(async () => {
        try {
            account = await api('admin/session');
        } catch (error) {
            signedOut();
            throw error;
        }
        await openDashboard();
    });
}
