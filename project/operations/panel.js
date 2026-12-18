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
    const { accounts, disabled, activeAccounts, messages, contacts } = await api('admin/overview');
    const grid = element('dl');
    grid.className = 'metrics';
    for (const [label, value] of Object.entries({
        Accounts: accounts, 'Disabled accounts': disabled, 'Accounts with active sessions': activeAccounts,
        Messages: messages, Contacts: contacts,
    })) {
        grid.append(element('div', undefined, element('dt', label), element('dd', value.toLocaleString())));
    }
    return [element('h2', 'Overview'), grid];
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
    const { wrap, body } = table(['Name', 'Email', 'Role', 'Status', 'Actions']);
    const title = element('h2', 'Account details');
    title.id = 'account-details-title';
    const fields = element('dl');
    const close = button('Close', () => details.close());
    const details = element('dialog', undefined, title, fields, close);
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
        if (!data.users.length) row(body, ['No accounts found.', '', '', '', '']);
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
                        'Account ID': selected.id,
                        'Created at': new Date(selected.createdAt).toLocaleString(),
                    };
                    fields.replaceChildren(...Object.entries(values).flatMap(([label, value]) => [
                        element('dt', label), element('dd', value),
                    ]));
                    details.showModal();
                });
            });
            actions.append(link);
            if (account.role === 'admin' && !user.disabled) {
                actions.append(button('Sign in as user', async () => {
                    const tab = window.open('', '_blank');
                    if (!tab) throw new Error('Allow pop-ups to sign in as this account.');
                    try {
                        tab.opener = null;
                        const session = await api('admin/impersonate', 'POST', { id: user.id });
                        tab.sessionStorage.setItem('radar-session', session.token);
                        tab.location.replace('/classic/?manual-login=1');
                    } catch (error) {
                        tab.close();
                        throw error;
                    }
                }));
            }
            async function change(details) {
                await api('admin/users', 'PATCH', { id: user.id, ...details });
                await load(after);
                inform('Account updated.');
            }
            if (user.id !== account.id && (account.role === 'admin' || user.role === 'member')) {
                actions.append(button(user.disabled ? 'Enable' : 'Suspend', () => change({ disabled: !user.disabled })),
                    button('End sessions', () => change({ revoke: true })));
                if (account.role === 'admin') {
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
            row(body, [user.name, user.email ?? '', user.role, user.disabled ? 'Suspended' : 'Active', actions]);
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
                control.required = true;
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

const views = { overview, users, settings, api: endpoints, audit };
async function show(view) {
    const version = ++renderVersion;
    active = view;
    for (const control of buttons) control.setAttribute('aria-pressed', String(control.dataset.view === active));
    content.replaceChildren(element('p', 'Loading…'));
    const nodes = await views[view](version);
    if (version === renderVersion) content.replaceChildren(...nodes);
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
