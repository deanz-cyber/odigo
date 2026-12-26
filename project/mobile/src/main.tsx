import { CallPreferences, CallProvider } from './chat-calls';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { avatarGalleries, avatarGalleryIndex, defaultAvatarId } from '../../radar-avatars.mjs';
import { useOdigoSounds } from './sounds';
import { connectRadarRealtime } from '../../radar-realtime.mjs';
import { Communication, Conversation } from './communication';
import { ApiError, backendUrl, errorText, filterLabels, filterOptions, intentions, isNative, label, moods, rememberedSession, request,
    savedSession, saveSession, statuses, topics, visibilities, type Account, type Option, type Payload,
    type Person, type Request, type Snapshot, type History, type Message, type ContactGroup } from './model';
import { Avatar, Icon, Modal, PersonRow, RadarFace, radarPageSize, Select, Sprite, StatusDot } from './visuals';
import './style.css';
import { desktop, Activity, Light } from './desktop';
import { embedded } from './environment';

declare global {
    interface Window {
        odigoDesktop?: { getVersion(): Promise<string> };
    }
}

const odigoInfo = registerPlugin<{
    info(): Promise<{version: string; build: number; channel: string}>;
    pushDevice(): Promise<{device: string; token: string}>;
    bindPush(data: {account: string; binding: string}): Promise<void>;
    clearPush(): Promise<{device?: string}>;
    pendingPush(): Promise<{account?: string; peer?: string}>;
    cancelPush(data: {peer: string}): Promise<void>;
    pushPrivacy(data: {enabled: boolean; preview: boolean}): Promise<void>;
    notificationSettings(): Promise<void>;
    background(): Promise<void>;
    addListener(event: 'pushChanged' | 'androidBack', callback: () => void): Promise<PluginListenerHandle>;
}>('OdigoInfo');
const nav = [['Contacts', 'contact'], ['Discover', 'radar'],
    ['Channels', 'channels'], ['Trending', 'trending']] as const;
type View = typeof nav[number][0];
type Panel = 'filters' | 'profile' | 'details' | 'inbox' | 'conversation' | 'compose' | 'add' | 'avatars' | 'edit-profile' | 'contact-group' | null;
type Criteria = Record<string, string>;
type PresenceItem = { key: 'status' | 'visibility' | 'mood' | 'intention'; title: string; row: number; options: Option[] };
const presence: PresenceItem[] = [
    { key: 'status', title: 'Status', row: 0, options: statuses },
    { key: 'visibility', title: 'Discovery visibility', row: 20, options: visibilities },
    { key: 'mood', title: 'Mood', row: 40, options: moods },
    { key: 'intention', title: 'Intention', row: 60, options: intentions },
];
const themes: Option[] = [
    ['ocean', 'Ocean Classic'],
    ['aurora', 'Aurora Glass'],
    ['arctic', 'Arctic Light'],
    ['matrix', 'Matrix Green'],
    ['tropical', 'Tropical Glass'],
    ['sunset', 'Sunset Copper'],
    ['lavender', 'Lavender'],
    ['midnight', 'Midnight Blue'],
    ['ivory', 'Ivory'],
    ['liquid', 'Liquid Glass'],

    ['steel', 'Metallic Blue'], ['retro', 'Retro Blue'], ['green', 'Green'], ['compact', 'Compact'],
];
const nativeDesktop = desktop;
const web = location.pathname === '/web/';
const widePanel = matchMedia('(min-width: 704px) and (min-height: 548px)');
const themeKey = web ? (desktop ? 'odigo-desktop-theme' : 'odigo-web-theme') : 'odigo-mobile-theme';
const defaultTheme = web ? (desktop ? 'ocean' : 'liquid') : 'steel';
function savedTheme() {
    const value = localStorage.getItem(themeKey) ?? (embedded ? null : localStorage.getItem('odigo-mobile-theme'));
    return value && themes.some(([key]) => key === value) ? value : defaultTheme;
}
function applyTheme(theme: string) {
    document.documentElement.dataset.odigoTheme = theme;
    if (embedded) parent.postMessage({type: 'odigo-accent', accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()}, location.origin);
}
if (embedded) document.documentElement.classList.add('embedded');
applyTheme(savedTheme());
const mobileFilters = Object.entries(filterLabels).filter(([key]) => key !== 'site');
const searchFilters = mobileFilters.filter(([key]) => key !== 'status');
const channelIcons: Record<string, string> = { Muzika: '♫', Internet: '⌨', Igre: '♟', 'Druženje': '♧' };
const empty: Snapshot = { people: [], messages: [], unread: [], archived: [], historyBefore: null };

function discoveryPreferences(owner: string): { criteria: Criteria; topics: string[] } {
    try {
        const saved = JSON.parse(localStorage.getItem('odigo-discovery:' + owner) ?? 'null');
        const criteria = Object.fromEntries(searchFilters.flatMap(([key]) => {
            const value = saved?.criteria?.[key];
            return filterOptions(key as keyof typeof filterLabels).some(([option]) => option === value) ? [[key, value]] : [];
        }));
        return { criteria, topics: topics.filter(topic => Array.isArray(saved?.topics) && saved.topics.includes(topic)) };
    } catch { return { criteria: {}, topics: [] }; }
}

const lanaPortraits = import.meta.glob<string>('./lana.{jpg,jpeg,png,webp}', {
    eager: true, query: '?url', import: 'default',
});
const lanaPortrait = Object.values(lanaPortraits)[0];

function Brand() {
    return <img className="brand" src={import.meta.env.BASE_URL + 'wordmark.png'} alt="Odigo" />;
}
function Login({ enter }: { enter: (profile: Account, remember: boolean) => void }) {
    const [register, setRegister] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy) return;
        const data = Object.fromEntries(new FormData(event.currentTarget));
        const remember = !register && data.remember === 'on';
        setBusy(true); setError('');
        try { enter(await request<Account>(register ? 'register' : 'login', { ...data, remember }), remember); }
        catch (err) {
            setError(err instanceof ApiError && err.status === 401 ? 'Incorrect email or password.' : errorText(err));
        } finally { setBusy(false); }
    }
    return <main className="shell login">
        <Brand />
        <form className="login-panel panel" onSubmit={submit}>
            <h1>{register ? 'Create Account' : 'Sign In'}</h1>
            {register && <label>Display name<input name="name" required maxLength={32} autoComplete="nickname" /></label>}
            {register && <label>Gender<select name="gender" defaultValue=""><option value="">Not specified</option>
                {filterOptions('gender').map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>}
            <label>Email<input name="email" required type="email" autoComplete="email" maxLength={254} /></label>
            <label>Password<input name="password" required type="password" minLength={register ? 8 : undefined}
                maxLength={128} autoComplete={register ? 'new-password' : 'current-password'} /></label>
            {!register && <label className="check"><input name="remember" type="checkbox" /> Remember me</label>}
            {error && <p role="alert">{error}</p>}
            <button className="metal-button wide" disabled={busy}>{register ? 'Create Account' : 'Sign In'}</button>
            <button className="text-button" type="button" onClick={() => { setRegister(!register); setError(''); }} disabled={busy}>
                {register ? 'Use an existing account' : 'Create an account'}
            </button>
        </form>
    </main>;
}

function useLive(api: Request) {
    const [snapshot, setSnapshot] = useState(empty);
    const [contacts, replaceContacts] = useState<Person[]>([]);
    const [contactGroups, replaceGroups] = useState<ContactGroup[]>([]);
    const groupVersion = useRef(0);
    const setContactGroups = (rows: ContactGroup[]) => { groupVersion.current++; replaceGroups(rows); };
    const contactsVersion = useRef(0);
    const setContacts = (rows: Person[]) => { contactsVersion.current++; replaceContacts(rows); };
    const [syncMs, setSyncMs] = useState<number>();
    const [online, setOnline] = useState<boolean | null>(null);
    const trigger = useRef<() => void>(() => {});
    const refresh = useCallback(() => trigger.current(), []);
    useEffect(() => {
        const controller = new AbortController();
        let running = false;
        let queued = false;
        async function poll() {
            if (controller.signal.aborted || (isNative && document.hidden)) return;
            if (running) { queued = true; return; }
            running = true;
            const version = contactsVersion.current;
            const groupRevision = groupVersion.current;
            try {
                const start = performance.now();
                const signal = controller.signal;
                const current = await api<Snapshot>('sync', {}, signal);
                const elapsed = Math.round(performance.now() - start);
                const [saved, groups] = await Promise.all([
                    api<Person[]>('mobile/contacts', {}, signal),
                    api<ContactGroup[]>('mobile/groups', {}, signal),
                ]);
                if (controller.signal.aborted) return;
                if (desktop) setSyncMs(elapsed);
                setSnapshot(current);
                if (version === contactsVersion.current) replaceContacts(saved);
                if (groupRevision === groupVersion.current) replaceGroups(groups);
                setOnline(true);
            } catch {
                if (!controller.signal.aborted) setOnline(false);
            } finally {
                running = false;
                if (queued) { queued = false; void poll(); }
            }
        }
        trigger.current = () => { void poll(); };
        const realtime = connectRadarRealtime({
            updates: (after: number | null, signal: AbortSignal) => api('updates', { after }, signal),
            changed: trigger.current,
            connection: (connected: boolean) => { if (!connected) setOnline(false); },
        });
        const timer = window.setInterval(trigger.current, 12000);
        window.addEventListener('online', trigger.current);
        document.addEventListener('visibilitychange', trigger.current);
        void poll();
        return () => {
            controller.abort(); realtime.close(); clearInterval(timer);
            window.removeEventListener('online', trigger.current);
            document.removeEventListener('visibilitychange', trigger.current);
        };
    }, [api]);
    return { snapshot, contacts, setContacts, contactGroups, setContactGroups, online, syncMs, refresh };
}

function App({ account, updateAccount, signOut, restoreSession }: { account: Account;
    updateAccount: (profile: Account) => void; signOut: () => void; restoreSession: () => void }) {
    const [wide, setWide] = useState(widePanel.matches);
    const desktop = embedded ? wide : nativeDesktop;
    useEffect(() => {
        if (!embedded) return;
        const resize = () => setWide(widePanel.matches);
        widePanel.addEventListener('change', resize);
        return () => widePanel.removeEventListener('change', resize);
    }, []);
    useEffect(() => {
        if (!embedded) return;
        document.documentElement.classList.toggle('desktop', wide);
        return () => document.documentElement.classList.remove('desktop');
    }, [wide]);
    const token = account.token;
    const api = useCallback<Request>(async (endpoint, data, signal) => {
        try { return await request(endpoint, data, token, signal); }
        catch (err) {
            if (err instanceof ApiError && err.status === 401) restoreSession();
            throw err;
        }
    }, [token, restoreSession]);
    const { snapshot, contacts, setContacts, contactGroups, setContactGroups, online, syncMs, refresh } = useLive(api);
    const [view, setView] = useState<View>('Discover');
    const [panel, setPanel] = useState<Panel>(null);
    const [sendWithEnter, setSendWithEnter] = useState(() => !isNative || localStorage.getItem('odigo-enter:' + account.id) === 'true');
    const [privatePush, setPrivatePush] = useState(() => localStorage.getItem('odigo-private-push:' + account.id) !== 'false');
    const [pushPreview, setPushPreview] = useState(() => localStorage.getItem('odigo-push-preview:' + account.id) === 'true');
    const signingOut = useRef(false);
    const [chatDetails, setChatDetails] = useState(false);
    const [presenceMenu, setPresenceMenu] = useState<PresenceItem | null>(null);
    const [selected, setSelected] = useState<Person | undefined>();
    const [groups, setGroups] = useState(false);
    const [criteria, setCriteria] = useState<Criteria>(() => discoveryPreferences(account.id).criteria);
    const [trending, setTrending] = useState<Criteria>({});
    const [editingGroupId, setEditingGroupId] = useState<string>();
    const [groupName, setGroupName] = useState('');
    const [confirmGroupDelete, setConfirmGroupDelete] = useState(false);
    const [theme, setTheme] = useState(savedTheme);
    const [draft, setDraft] = useState<Criteria>({});
    const [selectedTopics, setSelectedTopics] = useState<string[]>(() => discoveryPreferences(account.id).topics);
    const [draftTopics, setDraftTopics] = useState<string[]>([]);
    const [profileDraft, setProfileDraft] = useState<Criteria>({});
    const [contactSearch, setContactSearch] = useState('');
    const [gallery, setGallery] = useState(0);
    const [showArchive, setShowArchive] = useState(false);
    const [archiveOverrides, setArchiveOverrides] = useState<Record<string, boolean>>({});
    const [olderMessages, setOlderMessages] = useState<Message[]>([]);
    const [historyBefore, setHistoryBefore] = useState<number | null>();
    const { enabled: sound, toggle: toggleSound, sounds } = useOdigoSounds();
    const [results, setResults] = useState<Person[] | null>(null);
    const [page, setPage] = useState(0);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [versionInfo, setVersionInfo] = useState<Record<string, { version: string; channel: string; build: number }> | null>(null);
    const [installed, setInstalled] = useState<{version: string; build: number; channel: string} | null>(null);
    const [desktopVersion, setDesktopVersion] = useState<string | null>(null);
    const [updateStatus, setUpdateStatus] = useState('');
    useEffect(() => {
        if (isNative) odigoInfo.info().then(setInstalled).catch(() => {});
        if (desktop) window.odigoDesktop?.getVersion().then(setDesktopVersion).catch(() => {});
    }, []);
    async function checkAndroidUpdate() {
        if (!installed || updateStatus === 'Checking…') return;
        setUpdateStatus('Checking…');
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        try {
            const response = await fetch(backendUrl('/api/update-check?platform=android&architecture=universal&channel=' + encodeURIComponent(installed.channel) + '&version=' + encodeURIComponent(installed.version)), {cache: 'no-store', signal: controller.signal});
            if (!response.ok) throw new Error('Update check failed');
            const data = await response.json();
            setUpdateStatus(data.updateAvailable ? 'Update available. Open Android downloads.' : 'No update available.');
        } catch { setUpdateStatus('Update check failed. Try again later.'); }
        finally { clearTimeout(timeout); }
    }
    const requestCount = useRef(0);
    const [radarScanning, setRadarScanning] = useState(false);
    const firstNotification = useRef<number | null>(null);
    const people = snapshot.people.filter(person => person.id !== account.id);
    const unreadCount = snapshot.unread.reduce((sum, item) => sum + item.count, 0);
    const unreadLatest = Math.max(0, ...snapshot.unread.map(item => item.latestId));
    const latest = snapshot.messages.at(-1)?.id ?? 0;
    const installedVersion = isNative ? installed?.version : desktop ? desktopVersion : versionInfo?.web?.version;
    const close = () => { setChatDetails(false); setPanel(null); setError(''); };
    const closeDetails = () => {
        if (chatDetails) { setChatDetails(false); setError(''); }
        else close();
    };
    const open = (next: Panel, person?: Person) => {
        setChatDetails(false); setSelected(person); setPanel(next); setError('');
        if (next === 'avatars') setGallery(avatarGalleryIndex(account.avatar_id ?? defaultAvatarId(account.id)));
        if (next === 'edit-profile') {
            const fields = account as unknown as Record<string, unknown>;
            setProfileDraft(Object.fromEntries(['topic', ...mobileFilters.map(([key]) => key)].map(key =>
                [key, typeof fields[key] === 'string' ? fields[key] : ''])));
        }
        if (next === 'filters') { setDraft(criteria); setDraftTopics(selectedTopics); }
    };
    const backAction = useRef<() => void>(() => {});
    backAction.current = () => {
        const call = document.querySelector('dialog.odigo-call[open]');
        if (call) {
            call.dispatchEvent(new Event('cancel', { cancelable: true }));
            return;
        }
        if (chatDetails) closeDetails();
        else if (presenceMenu) setPresenceMenu(null);
        else if (panel === 'compose') selected ? open('conversation', selected) : open('inbox');
        else if (panel === 'conversation') open('inbox');
        else if (panel) close();
        else void odigoInfo.background().catch(() => {});
    };
    useEffect(() => {
        if (!isNative) return;
        const listener = odigoInfo.addListener('androidBack', () => backAction.current()).catch(() => undefined);
        return () => { void listener.then(handle => handle?.remove()); };
    }, []);
    useEffect(() => {
        if (isNative) void odigoInfo.pushPrivacy({enabled: privatePush, preview: pushPreview}).catch(() => {});
    }, [privatePush, pushPreview]);
    useEffect(() => {
        if (!isNative) return;
        const controller = new AbortController();
        let peer: string | undefined;
        let registered = false;
        let running = false;
        let queued = false;
        async function synchronizePush() {
            if (document.hidden || controller.signal.aborted || signingOut.current) return;
            if (running) { queued = true; return; }
            running = true;
            try {
                const pending = await odigoInfo.pendingPush();
                if (pending.account === account.id && pending.peer) peer = pending.peer;
                if (peer) {
                    const signal = controller.signal;
                    const { messages } = await api<History>('history', {peer}, signal);
                    if (controller.signal.aborted || signingOut.current) return;
                    const other = messages.at(-1);
                    if (other) {
                        const inbound = other.from === peer;
                        open('conversation', {id: peer, name: inbound ? other.fromName : other.toName,
                            avatar_id: inbound ? other.fromAvatar : other.toAvatar, status: ''});
                        refresh();
                    }
                    peer = undefined;
                }
                if (!registered) {
                    const device = await odigoInfo.pushDevice();
                    if (controller.signal.aborted || signingOut.current) return;
                    const signal = controller.signal;
                    const {binding} = await api<{binding: string}>('mobile/push', {...device, preview: !privatePush && pushPreview}, signal);
                    if (!controller.signal.aborted && !signingOut.current) {
                        await odigoInfo.bindPush({account: account.id, binding});
                        registered = true;
                    }
                }
            } catch {
                // Resume, reconnection or the retry timer can complete pending work.
            } finally {
                running = false;
                if (queued) { queued = false; void synchronizePush(); }
            }
        }
        const onResume = () => { registered = false; void synchronizePush(); refresh(); };
        const listener = odigoInfo.addListener('pushChanged', onResume).catch(() => undefined);
        window.addEventListener('online', onResume);
        const timer = window.setInterval(() => { if (!registered || peer) void synchronizePush(); }, 15000);
        void synchronizePush();
        return () => {
            controller.abort();
            clearInterval(timer);
            window.removeEventListener('online', onResume);
            void listener.then(handle => handle?.remove());
        };
    }, [account.id, api, refresh, privatePush, pushPreview]);
    const cancelMessageNotification = useCallback((peer: string) => {
        if (isNative) void odigoInfo.cancelPush({peer}).catch(() => {});
    }, []);
    useEffect(() => {
        localStorage.setItem('odigo-discovery:' + account.id, JSON.stringify({ criteria, topics: selectedTopics }));
    }, [account.id, criteria, selectedTopics]);
    useEffect(() => {
        applyTheme(theme);
        localStorage.setItem(themeKey, theme);
    }, [theme]);
    useEffect(() => {
        request<Record<string, { version: string; channel: string; build: number }>>('version').then(setVersionInfo).catch(() => {});
    }, []);
    const editingGroup = contactGroups.find(group => group.id === editingGroupId);
    function editGroup(group?: ContactGroup) {
        setEditingGroupId(group?.id); setGroupName(group?.name ?? ''); setConfirmGroupDelete(false); open('contact-group');
    }
    async function changeGroup(data: Payload) {
        if (busy) return;
        setBusy(true); setError('');
        try {
            const updated = await api<ContactGroup[]>('mobile/groups', data);
            setContactGroups(updated);
            if (data.action !== 'membership') close();
            refresh();
        } catch (err) { setError(errorText(err)); }
        finally { setBusy(false); }
    }
    const presenceValue = (item: PresenceItem) => String(account[item.key] || item.options[0][0]);
    const avatarPerson = (person: Person) => people.find(row => row.id === person.id) ?? contacts.find(row => row.id === person.id) ?? person;
    const currentPeer = selected && avatarPerson(selected);
    const selectedSaved = selected && contacts.some(person => person.id === selected.id);

    useEffect(() => {
        if (online !== true) return;
        if (firstNotification.current !== null && unreadLatest > firstNotification.current) {
            void sounds.play('MsgArrived');
        }
        firstNotification.current = Math.max(firstNotification.current ?? 0, unreadLatest);
    }, [online, sounds, unreadLatest]);

    function switchView(next: View) {
        if (view !== next) {
            requestCount.current++;
            setRadarScanning(false);
            sounds.stop('GoRadar');
            sounds.stop('GoEnd');
            setView(next); setResults(null); setPage(0); setBusy(false); setError('');
        }
    }
    async function scan(selection = criteria, searchTopics = selectedTopics) {
        const sequence = ++requestCount.current;
        setRadarScanning(true);
        setBusy(true); setError(''); setResults(null);
        sounds.stop('GoEnd');
        void sounds.play('GoRadar');
        const minimumSweep = new Promise(resolve => window.setTimeout(resolve, 1350));
        const query = { ...selection, topics: searchTopics };
        try {
            const [rows] = await Promise.all([api<Person[]>('radar', query), minimumSweep]);
            if (sequence !== requestCount.current) return;
            setResults(rows); setPage(0);
            sounds.stop('GoRadar');
            void sounds.play('GoEnd');
        } catch (err) {
            if (sequence === requestCount.current) setError(errorText(err));
        } finally {
            if (sequence === requestCount.current) { sounds.stop('GoRadar'); setRadarScanning(false); setBusy(false); }
        }
    }
    async function changePresence(item: PresenceItem, value: string) {
        if (busy) return;
        setBusy(true); setError('');
        try {
            const profile = await api<Account>('mobile/presence', { [item.key]: item.key === 'visibility' ? Number(value) : value });
            updateAccount({ ...profile, token }); setPresenceMenu(null); refresh();
        } catch (err) { setError(errorText(err)); }
        finally { setBusy(false); }
    }
    async function changeContact(person: Person) {
        if (busy) return;
        setBusy(true); setError('');
        try {
            setContacts(await api<Person[]>('mobile/contacts', { peer: person.id, saved: !selectedSaved }));
            refresh();
        } catch (err) { setError(errorText(err)); }
        finally { setBusy(false); }
    }
    async function saveProfile(event: FormEvent) {
        event.preventDefault();
        if (busy) return;
        setBusy(true); setError('');
        try {
            const profile = await api<Account>('mobile/presence', profileDraft);
            updateAccount({ ...profile, token }); open('profile'); refresh();
        } catch (err) { setError(errorText(err)); }
        finally { setBusy(false); }
    }
    async function saveAvatar(avatar_id: number | null) {
        if (busy) return;
        setBusy(true); setError('');
        try {
            const profile = await api<Account>('presence', { avatar_id });
            updateAccount({ ...profile, token }); open('profile'); refresh();
        } catch (err) { setError(errorText(err)); }
        finally { setBusy(false); }
    }
    const archived = new Set(snapshot.archived);
    for (const [peer, saved] of Object.entries(archiveOverrides)) {
        if (saved) archived.add(peer); else archived.delete(peer);
    }
    useEffect(() => {
        setArchiveOverrides(current => {
            const pending = Object.entries(current).filter(([peer, saved]) => snapshot.archived.includes(peer) !== saved);
            return pending.length === Object.keys(current).length ? current : Object.fromEntries(pending);
        });
    }, [snapshot.archived]);
    async function archiveConversation(person: Person) {
        if (busy) return;
        const next = !archived.has(person.id);
        setBusy(true); setError('');
        try {
            await api('archive', { peer: person.id, archived: next });
            setArchiveOverrides(current => ({ ...current, [person.id]: next }));
            refresh();
        } catch (err) { setError(errorText(err)); }
        finally { setBusy(false); }
    }
    const inboxCursor = historyBefore === undefined ? snapshot.historyBefore : historyBefore;
    async function loadOlderConversations() {
        if (!inboxCursor || busy) return;
        setBusy(true); setError('');
        try {
            const history = await api<History>('history', { before: inboxCursor });
            setOlderMessages(rows => [...history.messages, ...rows]);
            setHistoryBefore(history.historyBefore);
        } catch (err) { setError(errorText(err)); }
        finally { setBusy(false); }
    }
    const inbox = new Map<string, Person>();
    for (const row of [...olderMessages, ...snapshot.messages].reverse()) {
        const sent = row.from === account.id;
        const id = sent ? row.to : row.from;
        if (!inbox.has(id)) inbox.set(id, {
            id, name: sent ? row.toName : row.fromName, avatar_id: sent ? row.toAvatar : row.fromAvatar,
            status: 'Van mreže',
        });
    }
    for (const row of snapshot.unread) {
        if (!inbox.has(row.peer)) inbox.set(row.peer, { id: row.peer, name: row.name, avatar_id: null,
            status: 'Van mreže' });
    }
    const inboxRows = [...inbox.values()].filter(person => archived.has(person.id) === showArchive);
    const recipients = [...new Map([...inbox.values(), ...contacts, ...people].map(person => [person.id, person])).values()];

    const filtered = selectedTopics.length > 0 || Object.values(criteria).some(Boolean);
    const visiblePeers = snapshot.people.filter(person => person.id !== account.id);
    const visiblePeerIds = new Set(visiblePeers.map(person => person.id));
    const available = busy ? [] : !filtered ? visiblePeers : (results ?? [])
        .filter(person => online !== true || visiblePeerIds.has(person.id));
    const perPage = desktop ? 6 : radarPageSize;
    const maxPages = Math.max(1, Math.ceil(available.length / perPage));
    const activePage = Math.min(page, maxPages - 1);
    const dots = available.slice(activePage * perPage, (activePage + 1) * perPage).map(avatarPerson);
    const topicOptions: Option[] = topics.map(topic => [topic, label(topic)]);
    function summary(key: string, fallback: string) { return label(criteria[key]) || fallback; }
    const topicsSummary = selectedTopics.map(value => label(value)).join(', ') || 'All Topics';
    const applyFilters = () => {
        setCriteria(draft); setSelectedTopics(draftTopics); void sounds.play('WingOpen');
        close(); void scan(draft, draftTopics);
    };
    const term = contactSearch.trim().toLocaleLowerCase();
    const match = (person: Person) => [person.name, label(person.mood), label(person.topic)]
        .some(value => value.toLocaleLowerCase().includes(term));
    const matchingContacts = contacts.filter(match);
    const rankedTopics = (source: Person[]) => topicOptions.map(([topic, name]) => ({
        topic, name, count: source.filter(person => person.topic === topic).length,
    })).sort((a, b) => b.count - a.count);
    const channelTopics = rankedTopics(people);
    const hotTopics = rankedTopics(results ?? people).filter(topic => topic.count > 0);
    const channelSearch = (topic: string) => {
        switchView('Discover'); setSelectedTopics([topic]); setCriteria({});
        void scan({}, [topic]);
    };
    const matchingPeople = snapshot.people.filter(person =>
        person.id !== account.id &&
        !contacts.some(contact => contact.id === person.id) && match(person));


    const chats = desktop ? [...inbox.values()].filter(p => !archived.has(p.id)).map(avatarPerson) : [];
    const recent = desktop ? [...new Map([...chats, ...contacts, ...people, ...visiblePeers]
        .map(p => [p.id,p])).values()].slice(0,6) : [];
    const showInbox = () => { setShowArchive(false); open('inbox'); };
    useEffect(() => {
        if (!embedded) return;
        function shortcut(event: MessageEvent) {
            if (event.origin !== location.origin || event.source !== parent || event.data?.type !== 'odigo-tool') return;
            if (panel || presenceMenu || busy) return;
            if (topics.includes(event.data.topic)) {
                channelSearch(event.data.topic);
                return;
            }
            switch (event.data.action) {
                case 'inbox': showInbox(); break;
                case 'filters': switchView('Discover'); open('filters'); break;
                case 'profile': open('profile'); break;
            }
        }
        window.addEventListener('message',shortcut);
        return () => window.removeEventListener('message',shortcut);
    });
    const quickScan = (next: Criteria, choices: string[]) => {
        setCriteria(next); setSelectedTopics(choices); void scan(next,choices);
    };
    return <CallProvider api={api} owner={account.id} enabled={Capacitor.getPlatform() === 'android'} brand={<Brand />}><main className={Capacitor.getPlatform() === 'android' ? 'shell android-shell' : 'shell'}>
        {desktop ? <>
            <header className="desk-title"><Brand />
                <button onClick={() => setPresenceMenu(presence[1])}><Light status={account.status}/>
                    {label(account.status)} ({account.visibility === 2 ? 'Hidden' : 'Visible'}) ﹀</button>
            </header>
            <aside className="rail">
                <button className="identity" onClick={() => open('profile')} aria-label="Profile and preferences">
                    <Avatar person={account} size={48}/><span><strong>{account.name}</strong>
                    <small><Light status={account.status}/>{label(account.status)}</small></span>
                </button>
                <button className="my-status" onClick={() => setPresenceMenu(presence[0])}><Light status={account.status}/>
                    {account.status === 'Dostupan' ? 'Available' : label(account.status)} <span>⌄</span></button>
                <div className="shortcuts">
                    <button aria-label="Messages" onClick={showInbox}><Icon name="mail"/>{!!unreadCount && <b>{unreadCount}</b>}</button>
                    <button aria-label="Unread conversations" onClick={() => {
                        const peer = snapshot.unread[0]?.peer;
                        if (peer && inbox.has(peer)) open('conversation', avatarPerson(inbox.get(peer)!)); else showInbox();
                    }}><Icon name="bell"/>{!!snapshot.unread.length && <b>{snapshot.unread.length}</b>}</button>
                </div>
                <nav aria-label="Main navigation">{([
                    ['Graph','graph','Trending'],['Search','discover',null],['Radar','radar','Discover'],
                    ['Content','file','Channels'],['Friends','contact','Contacts']
                ] as const).map(([name,icon,target]) => <button key={name}
                    aria-current={view === target ? 'page' : undefined}
                    onClick={() => { switchView(target ?? 'Discover'); if (!target) open('filters'); }}>
                    <Icon name={icon} size={21}/>{name}</button>)}</nav>
                <div className="rail-bottom">
                    {presence.slice(2).map(item => <button key={item.key} title={item.title} aria-label={item.title}
                        onClick={() => setPresenceMenu(item)}><Sprite row={item.row} frame={Math.max(0,item.options.findIndex(([k])=>k===presenceValue(item)))} size={19}/></button>)}
                </div>
                <div className="watermark" aria-hidden="true">Ø</div>
            </aside>
            <Activity chats={chats} recent={recent} snapshot={snapshot} self={account.id}
                talk={p => open('conversation',p)} inbox={showInbox}/>
            <footer className="desk-foot">
                <span><Light status={online ? 'Dostupan' : 'Van mreže'}/>{online ? 'Connected' : online === false ? 'Reconnecting…' : 'Connecting…'}{online && syncMs !== undefined && ' · '+syncMs+' ms'}</span>
                <button data-sound-toggle aria-label="Sound effects" aria-pressed={sound} onClick={toggleSound}>
                    <Icon name={sound ? 'sound':'muted'} size={16}/>Sound: {sound ? 'On':'Off'}<i/></button>
                <label>Theme <Select aria="Desktop theme" value={theme} options={themes} onChange={setTheme}/></label>
                <small>Odigo {installedVersion ? 'v' + installedVersion : 'version unavailable'}</small>
            </footer>
        </> : <>
        <header className="topbar"><Brand /><div className="header-actions">
            {view === 'Discover' && <button className="icon-button" data-wing aria-label="Search Filters"
                title="Search Filters" onClick={() => open('filters')}>
                <Icon name="filter" />
            </button>}
            <button className="icon-button" data-sound-toggle aria-label="Sound effects" aria-pressed={sound}
                title={sound ? 'Mute sound effects' : 'Enable sound effects'} onClick={toggleSound}>
                <Icon name={sound ? 'sound' : 'muted'} />
            </button>
            <button className="icon-button" onClick={() => open('inbox')} aria-label={unreadCount ? `Messages, ${unreadCount} unread` : 'Messages'}>
                <Icon name="mail" />{unreadCount > 0 && <span className="badge">{Math.min(unreadCount, 99)}</span>}</button>
            <button className="icon-button" aria-label="Profile and preferences" onClick={() => open('profile')}>
                <Icon name="profile" /></button>
        </div></header>
        <div className={`presence${isNative ? ' native-presence' : ''}`} aria-label="Personal Presence">
            {presence.map(item => {
                const value = presenceValue(item);
                const index = item.options.findIndex(([key]) => key === value);
                const text = item.options[index]?.[1] ?? label(value);
                return <button key={item.key} aria-label={`${item.title}: ${text}`}
                    onClick={() => { setPresenceMenu(item); setError(''); }}>
                    <Sprite row={item.row} frame={Math.max(0, index)} size={29} />
                    <span>{text}</span>
                </button>;
            })}
        </div>
        {online === false && <p className="notice" role="status">Reconnecting…</p>}
        </>}
        <section className={`page page-${view.toLowerCase()}`}>
            {view === 'Contacts' && <>
                <h1>Contact List</h1>
                <div className="contact-tabs"><div className="segments">
                    <button aria-pressed={!groups} onClick={() => setGroups(false)}>Contacts</button>
                    <button aria-pressed={groups} onClick={() => setGroups(true)}>Groups</button>
                </div><button className="icon-button" aria-label={groups ? "Create group" : "Add contact"} onClick={() => groups ? editGroup() : open('add')}><Icon name="add" /></button></div>
                {!groups && <input type="search" aria-label="Find a person"
                    placeholder="Name, mood or topic" value={contactSearch} onChange={event => setContactSearch(event.target.value)} />}
                {!groups ? <section className="panel contact-panel" aria-label="Friends">
                    <h2>▾ &nbsp; Friends ({contacts.length})</h2>
                    {matchingContacts.map(person => <PersonRow key={person.id} person={person} open={() => open('conversation', person)} />)}
                    {!matchingContacts.length && <p className="empty">{term ? 'No saved contacts match.' : 'Add a contact from Friends Finder or Radar.'}</p>}
                </section> : <section className="panel"><h2>Groups</h2>
                    {contactGroups.map(group => {
                        const members = contacts.filter(person => group.members.includes(person.id));
                        return <details className="contact-group" key={group.id}>
                            <summary>{group.name} ({members.length})</summary>
                            {members.map(person => <PersonRow key={person.id} person={person}
                                open={() => open('conversation', person)} />)}
                            <button className="metal-button" onClick={() => editGroup(group)}>Edit {group.name}</button>
                        </details>;
                    })}
                    {!contactGroups.length && <p className="empty">Create a group to organize your saved contacts.</p>}
                </section>}
                {!groups && <section className="panel"><h2>Online People</h2>
                    {matchingPeople.map(person => <PersonRow key={person.id} person={person} open={() => open('conversation', person)} />)}
                    {!matchingPeople.length && <p className="empty">No matching people.</p>}
                </section>}
            </>}
            {view === 'Discover' && <>
                {desktop ? <div className="desk-heading"><em>Ø</em> Radar <small>Discover people around you</small></div> : <>
                <h1>Discover</h1>
                <p className="subtitle">{topicsSummary}</p></>}
                <RadarFace compact={desktop} people={dots} scanning={location.pathname === '/web/' ? radarScanning : busy} select={person => open('conversation', person)} />
                <div className="go-line">
                    {(desktop || maxPages > 1) && <button className="metal-button" aria-label="Previous results" disabled={activePage === 0}
                        onClick={() => setPage(activePage - 1)}>‹</button>}
                    <button className="metal-button go" disabled={busy} onClick={() => void scan()}>GO</button>
                    {(desktop || maxPages > 1) && <button className="metal-button" aria-label="Next results" disabled={activePage === maxPages - 1}
                        onClick={() => setPage(activePage + 1)}>›</button>}
                </div>
                {desktop ? <div className="desk-filters">
                    <label>Topic / Category<Select aria="Topic" value={selectedTopics.length>1?'multi':selectedTopics[0] ?? ''}
                        options={selectedTopics.length>1 ? [['multi',topicsSummary],...topicOptions] : topicOptions}
                        any="All Topics" onChange={v => quickScan(criteria,v ? [v] : [])}/></label>
                    <button title="Refresh" aria-label="Refresh" onClick={() => void scan()}>↻</button>
                    <small>Online users only</small>
                    <button aria-label="Search Filters" title="Search Filters" onClick={() => open('filters')}><Icon name="sliders" size={17}/></button>
                </div> : <button data-wing className="panel criteria" onClick={() => open('filters')}>
                    <span>Topics: {topicsSummary}</span><span>Age range: {summary('age', 'Any')}</span>
                    <span>Gender: {summary('gender', 'Any')}</span><span>Region: {summary('region', 'World')}</span>
                    <span>Language: {summary('language', 'Any')}</span>
                </button>}
                {!busy && !results && filtered && <p className="result-note">Press GO to apply saved filters.</p>}
                {!busy && (results || (online && !filtered)) && available.length === 0 &&
                    <p className="result-note no-matches" role="status">No matching people.</p>}
                {!desktop && maxPages > 1 && <p className="result-note" role="status">Page {activePage + 1} of {maxPages}</p>}
            </>}
            {view === 'Channels' && <>
                <h1>Content Channels</h1><p className="subtitle">All Channels</p>
                <div className="channel-list">
                    {channelTopics.map(({ topic, name, count }) =>
                        <button key={topic} className="metal-button channel-row" onClick={() => channelSearch(topic)}>
                            <span aria-hidden="true">{channelIcons[topic]}</span><strong>{name}</strong><small>{count} online ›</small>
                        </button>)}
                </div>
                <button className="metal-button wide" onClick={() => switchView('Discover')}>Browse All Topics</button>
            </>}
            {view === 'Trending' && <>
                <h1>What's Hot Now</h1><p className="subtitle">All Topics</p>
                <div className="panel trending-controls">
                    <label>Topic <Select aria="Topic" options={topicOptions} any="All Topics" value={trending.topic ?? ''}
                        onChange={topic => setTrending({ ...trending, topic })} /></label>
                    {(['language', 'region', 'age', 'gender'] as const).map(key => <label key={key}>{filterLabels[key]}
                        <Select aria={filterLabels[key]} options={filterOptions(key)} any={key === 'region' ? 'World' : 'Any'}
                            value={trending[key] ?? ''} onChange={value => setTrending({ ...trending, [key]: value })} />
                    </label>)}
                    <button className="metal-button go" disabled={busy} onClick={() => {
                        const { topic, ...filters } = trending;
                        switchView('Discover');
                        quickScan(filters, topic ? [topic] : []);
                    }}>GO</button>
                </div>
                <section className="panel"><h2>Hot Now</h2>
                    {hotTopics.map(({ topic, name, count }) =>
                        <button key={topic} className="person-row" onClick={() => channelSearch(topic)}>
                            <strong>{name}</strong>{desktop && <meter aria-label={name} min={0} max={hotTopics[0]?.count || 1} value={count}/>}<span className="row-arrow">{count} online ›</span>
                        </button>)}
                    {hotTopics.length === 0 && <p className="empty">No matching online activity.</p>}
                    {results?.map(person => <PersonRow key={person.id} person={person}
                        open={() => open('conversation', person)} />)}
                </section>
            </>}
            {!panel && !presenceMenu && error && <p role="alert" className="notice">{error}</p>}
        </section>
        {!desktop && <nav className="navigation" aria-label="Main navigation">
            {nav.map(([name, icon]) => <button key={name} aria-current={view === name ? 'page' : undefined}
                onClick={() => switchView(name)}><Icon name={icon} /><span>{name}</span></button>)}
        </nav>}

        {presenceMenu && <Modal title={presenceMenu.title} close={() => setPresenceMenu(null)}>
            <div className="dialog-body presence-options">
                {presenceMenu.options.map(([value, text], index) => <button key={value} className="person-row" disabled={busy}
                    aria-pressed={presenceValue(presenceMenu) === value} onClick={() => void changePresence(presenceMenu, value)}>
                    <Sprite row={presenceMenu.row} frame={index} />{text}
                </button>)}
                {error && <p role="alert">{error}</p>}
            </div>
        </Modal>}
        {panel === 'filters' && <Modal title="Search Filters" close={() => { void sounds.play('WingOpen'); close(); }}>
            <div className="dialog-body filter-dialog">
                <fieldset className="topic-choices">
                    <legend>Topics</legend>
                    <label><input type="checkbox" checked={!draftTopics.length} onChange={() => setDraftTopics([])} />All Topics</label>
                    {topicOptions.map(([value, title]) => <label key={value}>
                        <input type="checkbox" checked={draftTopics.includes(value)} onChange={event => setDraftTopics(values =>
                            event.target.checked ? [...values, value] : values.filter(item => item !== value))} />{title}
                    </label>)}
                </fieldset>
                {searchFilters.map(([key, title]) => <label key={key}>{title}
                    <Select aria={title} options={filterOptions(key as keyof typeof filterLabels)} value={draft[key] ?? ''}
                        any={key === 'region' ? 'World' : 'Any'}
                        onChange={value => setDraft({ ...draft, [key]: value })} />
                </label>)}
                <div className="dialog-actions"><button className="metal-button" onClick={() => { setDraft({}); setDraftTopics([]); }}>Reset</button>
                    <button className="metal-button" onClick={applyFilters}>GO</button></div>
            </div>
        </Modal>}
        {panel === 'profile' && <Modal title="Preferences" className="preferences" close={close}>
            <div className="dialog-body">
                <div className="person-row"><Avatar person={account} /><strong>{account.name}</strong></div>
                <div className="dialog-actions">
                    <button className="metal-button" onClick={() => open('avatars')}>Choose Avatar</button>
                    <button className="metal-button" onClick={() => open('edit-profile')}>Edit Profile</button>
                </div>
                <label className="theme-choice">{desktop ? "Desktop theme" : "Mobile theme"}
                    <Select aria={desktop ? "Desktop theme" : "Mobile theme"} value={theme} options={themes} onChange={setTheme} />
                </label>
                <a className="classic-link" href={desktop ? "/classic/" : "/"} target={desktop ? "_blank" : undefined} rel="noopener noreferrer">Open Classic (Serbian)</a>
                <label className="check"><input data-sound-toggle type="checkbox" checked={sound} onChange={toggleSound} /> Sound effects</label>
                {Capacitor.getPlatform() === 'android' && <CallPreferences owner={account.id} />}
                {isNative && <>
                    <label className="check"><input type="checkbox" checked={sendWithEnter} onChange={event => {
                        setSendWithEnter(event.target.checked);
                        localStorage.setItem('odigo-enter:' + account.id, String(event.target.checked));
                    }} /> Send with Enter</label>
                    <label className="check"><input type="checkbox" checked={privatePush} onChange={event => {
                        setPrivatePush(event.target.checked);
                        localStorage.setItem('odigo-private-push:' + account.id, String(event.target.checked));
                    }} /> Hide sender in notifications</label>
                    {!privatePush && <label className="check"><input type="checkbox" checked={pushPreview} onChange={event => {
                        setPushPreview(event.target.checked);
                        localStorage.setItem('odigo-push-preview:' + account.id, String(event.target.checked));
                    }} /> Include a message preview via Firebase</label>}
                    <button className="metal-button wide" onClick={() => void odigoInfo.notificationSettings().catch(() => {})}>Android notification settings</button>
                </>}
                <fieldset className="version-info">
                    <legend>About &amp; Updates</legend>
                    {isNative && <><p>Installed Android: {installed ? 'v' + installed.version + ' (' + installed.channel + ') build ' + installed.build : 'Version unavailable'}</p><button className="metal-button wide" disabled={!installed || updateStatus === 'Checking…'} onClick={() => void checkAndroidUpdate()}>Check for updates</button><p role="status">{updateStatus}</p><a href={backendUrl("/android/")} target="_blank" rel="noopener noreferrer">Android downloads</a></>}
                    {!isNative && <p>Installed {desktop ? 'Desktop' : 'Web'}: {installedVersion ? 'v' + installedVersion : 'Version unavailable'}</p>}
                    <p>Latest available component versions</p>
                    {versionInfo && Object.entries(versionInfo).map(([component, info]) => (
                        <div key={component} className="version-row">
                            <span className="version-label">{component.charAt(0).toUpperCase() + component.slice(1)}</span>
                            <span className="version-value">v{info.version} ({info.channel}) build {info.build}</span>
                        </div>
                    ))}
                </fieldset>
                {error && <p role="alert">{error}</p>}
                <button className="metal-button wide" disabled={busy} onClick={async () => {
                    setBusy(true);
                    signingOut.current = true;
                    try {
                        if (isNative) await odigoInfo.clearPush().catch(() => {});
                        await api('logout');
                        sessionStorage.removeItem('radar-session');
                        signOut();
                    } catch (err) { setError(errorText(err)); }
                    finally { signingOut.current = false; setBusy(false); }
                }}>Sign Out</button>
            </div>
        </Modal>}
        {panel === 'contact-group' && <Modal title={editingGroupId ? 'Edit Group' : 'Create Group'} close={close}>
            <div className="dialog-body group-editor">
                {(!editingGroupId || editingGroup) && <form onSubmit={event => {
                    event.preventDefault();
                    void changeGroup({ action: editingGroup ? 'rename' : 'create', id: editingGroup?.id, name: groupName });
                }}>
                    <label>Group name<input required maxLength={40} value={groupName}
                        onChange={event => setGroupName(event.target.value)} /></label>
                    <button className="metal-button" disabled={busy || !groupName.trim()}>Save Group</button>
                </form>}
                {editingGroup && <>
                    <fieldset><legend>Members</legend>
                        {contacts.map(person => <label key={person.id} className="check">
                            <input type="checkbox" checked={editingGroup.members.includes(person.id)} disabled={busy}
                                onChange={event => void changeGroup({ action: 'membership', id: editingGroup.id,
                                    peer: person.id, member: event.target.checked })} />
                            {person.name}
                        </label>)}
                        {!contacts.length && <p>Add a contact before assigning group members.</p>}
                    </fieldset>
                    {confirmGroupDelete ? <div>
                        <p>Your contacts will remain in Friends.</p>
                        <button className="metal-button" disabled={busy}
                            onClick={() => void changeGroup({ action: 'remove', id: editingGroup.id })}>Confirm Delete Group</button>
                    </div> : <button className="metal-button" onClick={() => setConfirmGroupDelete(true)}>Delete Group</button>}
                </>}
                {editingGroupId && !editingGroup && <p>This group is no longer available.</p>}
                {error && <p role="alert">{error}</p>}
            </div>
        </Modal>}
        {panel === 'edit-profile' && <Modal title="Edit Profile" close={() => open('profile')}>
            <form className="dialog-body filter-dialog" onSubmit={saveProfile}>
                <label>My Topic <Select aria="My Topic" options={topicOptions} value={profileDraft.topic ?? ''}
                    onChange={topic => setProfileDraft({ ...profileDraft, topic })} /></label>
                {mobileFilters.map(([key, title]) => <label key={key}>{title}
                    <Select aria={title} options={filterOptions(key as keyof typeof filterLabels)} value={profileDraft[key] ?? ''}
                        any={['mood', 'status'].includes(key) ? undefined : 'Not specified'}
                        onChange={value => setProfileDraft({ ...profileDraft, [key]: value })} />
                </label>)}
                <button className="metal-button" disabled={busy}>Save Profile</button>
                {error && <p role="alert">{error}</p>}
            </form>
        </Modal>}
        {panel === 'avatars' && <Modal title="Choose Avatar" close={() => open('profile')}>
            <div className="dialog-body">
                <Select aria="Avatar gallery" value={String(gallery)} options={avatarGalleries.map((entry, index) =>
                    [String(index), entry.name === 'Radar Chat' ? entry.name : `Gallery ${index}`])}
                    onChange={value => setGallery(Number(value))} />
                <div className="avatar-picker">
                    {avatarGalleries[gallery].avatars.map((entry, index) =>
                        <button key={entry.id} className="metal-button" disabled={busy} aria-label={`Avatar ${index + 1}`}
                            aria-pressed={entry.id === (account.avatar_id ?? defaultAvatarId(account.id))}
                            onClick={() => void saveAvatar(entry.id)}>
                            <Avatar person={{ id: account.id, avatar_id: entry.id }} size={37} />
                        </button>)}
                </div>
                <button className="metal-button wide" disabled={busy} onClick={() => void saveAvatar(null)}>Default avatar</button>
                {error && <p role="alert">{error}</p>}
            </div>
        </Modal>}
        {(panel === 'details' || chatDetails) && currentPeer && <Modal title="Details Card" className="details-card" close={closeDetails}>
            <div className="dialog-body">
                <div className="details-head">
                    <div className="details-identity"><h2>{currentPeer.name}</h2>
                        <span className="details-presence" data-available={currentPeer.status === 'Dostupan'}>{label(currentPeer.status)}</span>
                    </div>
                    <div className="details-portrait">
                        {Capacitor.getPlatform() === 'android' && lanaPortrait &&
                            currentPeer.account_type === 'bot' && currentPeer.name.trim().toLowerCase() === 'lana'
                            ? <img src={lanaPortrait} alt="" />
                            : <Avatar person={currentPeer} size={58} />}
                    </div>
                </div>
                <dl className="details-data">{([['Status', currentPeer.status], ['Gender', currentPeer.gender],
                    ['Mood', currentPeer.mood], ['Topic', currentPeer.topic]] as const)
                    .filter(([, value]) => value).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{label(value)}</dd></div>)}</dl>
                <div className="dialog-actions">
                    <button className="metal-button" disabled={busy} onClick={() => void changeContact(currentPeer)}>
                        <span className="details-action-icon"><Icon name="add" size={24} /></span>
                        {selectedSaved ? 'Remove contact' : 'Add contact'}</button>
                    <button className="metal-button" onClick={() => chatDetails ? closeDetails() : open('conversation', currentPeer)}>
                        <span className="details-action-icon"><Icon name="chat" size={24} /></span>
                        {chatDetails ? 'Back to Chat' : 'Talk…'}</button>
                </div>
                {error && <p role="alert">{error}</p>}
            </div>
        </Modal>}
        {panel === 'add' && <Modal title="Add Contact" close={close}>
            <div className="dialog-body">
                {people.filter(person => !contacts.some(row => row.id === person.id)).map(person =>
                    <PersonRow key={person.id} person={person} open={() => open('details', person)} />)}
                {!people.some(person => !contacts.some(row => row.id === person.id)) && <p>No people available to add.</p>}
            </div>
        </Modal>}
        {panel === 'inbox' && <Modal title="Messages" close={close}>
            <div className="dialog-body">
                <button className="metal-button wide" onClick={() => open('compose')}>New Message</button>
                <div className="segments inbox-tabs">
                    <button aria-pressed={!showArchive} onClick={() => setShowArchive(false)}>Inbox</button>
                    <button aria-pressed={showArchive} onClick={() => setShowArchive(true)}>Archive ({archived.size})</button>
                </div>
                {inboxRows.map(person => <div className="inbox-row" key={person.id}>
                    <PersonRow person={avatarPerson(person)} open={() => open('conversation', person)}
                        unread={snapshot.unread.find(row => row.peer === person.id)?.count} />
                    <button className="metal-button archive-button" disabled={busy}
                        aria-label={`${showArchive ? 'Restore' : 'Archive'} ${person.name}`}
                        onClick={() => void archiveConversation(person)}>
                        {showArchive ? 'Restore' : 'Archive'}
                    </button>
                </div>)}
                {inboxRows.length === 0 && <p>{showArchive ? 'No archived conversations.' : 'No conversations yet.'}</p>}
                {inboxCursor && <button className="metal-button wide" disabled={busy}
                    onClick={() => void loadOlderConversations()}>Older conversations</button>}
                {error && <p role="alert">{error}</p>}
            </div>
        </Modal>}
        {panel === 'conversation' && currentPeer && <Conversation key={currentPeer.id} peer={currentPeer} owner={account.id}
            latest={latest} api={api} close={close} refresh={refresh} sendWithEnter={sendWithEnter} onRead={cancelMessageNotification}
            details={() => setChatDetails(true)} discover={() => { switchView('Discover'); close(); }} compose={() => open('compose', currentPeer)} />}
        {panel === 'compose' && <Communication key={selected?.id ?? 'new'} initial={selected} owner={account.id} sendWithEnter={sendWithEnter}
            people={recipients} api={api} refresh={refresh} close={() => selected ? open('conversation', selected) : open('inbox')} />}
    </main></CallProvider>;
}

function Preview({signIn}: {signIn: () => void}) {
    const [theme, setTheme] = useState(() => themes.slice(0,10).some(([key]) => key === savedTheme()) ? savedTheme() : defaultTheme);
    useEffect(() => applyTheme(theme), [theme]);
    const [topic, setTopic] = useState('');
    useEffect(() => {
        function pick(event: MessageEvent) {
            if (event.origin !== location.origin || event.source !== parent || event.data?.type !== 'odigo-tool') return;
            if (!topics.includes(event.data.topic)) return;
            setTopic(event.data.topic);
        }
        window.addEventListener('message', pick);
        return () => window.removeEventListener('message', pick);
    }, []);
    useEffect(() => { parent.postMessage({type:'odigo-topic', topic},location.origin); }, [topic]);
    return <main className="preview">
        <header><Brand/><span>Radar preview</span>
            <Select aria="Theme" options={themes.slice(0,10)} value={theme} onChange={v => {
                setTheme(v); localStorage.setItem(themeKey,v);
            }}/>
            <button onClick={signIn}>Sign in</button>
        </header>
        <aside>
            <button onClick={signIn}>Guest</button>
            {([['Radar','radar'],['Graph','graph'],['Search','discover'],['Channels','channels'],['Friends','contact']] as const)
                .map(([name,icon]) => <button key={name} aria-current={name === 'Radar' ? 'page' : undefined}
                    onClick={signIn}>
                <Icon name={icon} size={18}/>{name}</button>)}
        </aside>
        <section>
            <Select aria="Radar topic" value={topic} any="All Topics" options={topics.map(t => [t,label(t)])} onChange={setTopic}/>
            <RadarFace compact people={[]} scanning={false} select={signIn}/>
            <button className="go" onClick={signIn}>GO →</button>
        </section>
        <article><strong>Active Chats</strong></article>
        <footer><button onClick={signIn}>Sign in or create an account →</button></footer>
    </main>;
}

export function Root() {
    const [preview, setPreview] = useState(embedded);
    const [account, setAccount] = useState<Account | null>(null);
    const [restoring, setRestoring] = useState(true);
    const [restoreError, setRestoreError] = useState(false);
    const signOut = useCallback(() => {
        if (isNative) void odigoInfo.clearPush().catch(() => {});
        saveSession(); setAccount(null);
    }, []);
    const restoreSession = useCallback(() => {
        if (isNative) void odigoInfo.clearPush().catch(() => {});
        setAccount(null); setRestoring(true);
    }, []);
    const enter = (profile: Account, remember: boolean) => {
        saveSession(profile.token, isNative && remember);
        setAccount(profile);
    };
    useEffect(() => {
        if (!restoring) return;
        const controller = new AbortController();
        request<Account | null>('session?restore=1', {}, savedSession() ?? undefined, controller.signal).then(profile => {
            if (profile) enter(profile, Boolean(rememberedSession()));
            else signOut();
            setRestoring(false);
        }).catch(err => {
            if (controller.signal.aborted) return;
            if (err instanceof ApiError && err.status === 401) signOut();
            else setRestoreError(true);
            setRestoring(false);
        });
        return () => controller.abort();
    }, [restoring, signOut]);
    useEffect(() => {
        if (!embedded) return;
        function open(event: MessageEvent) {
            if (event.source === parent && event.origin === location.origin && event.data === 'odigo-open') setPreview(false);
        }
        window.addEventListener('message', open);
        parent.postMessage({ type:'odigo-state', signedIn:!!account, preview }, location.origin);
        return () => window.removeEventListener('message', open);
    }, [!!account, preview]);
    if (restoring) return <div className="shell login"><Brand /><p role="status">Connecting…</p></div>;
    if (restoreError) return <div className="shell login"><Brand /><p role="alert">Could not connect.</p>
        <button className="metal-button" onClick={() => { setRestoreError(false); setRestoring(true); }}>Retry</button>
        <button className="text-button" onClick={() => { signOut(); setRestoreError(false); }}>Use a different account</button></div>;
    return account ? <App account={account} updateAccount={setAccount} signOut={signOut} restoreSession={restoreSession} />
        : preview ? <Preview signIn={() => setPreview(false)}/>
        : <>{embedded && <button className="demo-back" onClick={() => setPreview(true)}>← Radar preview</button>}<Login enter={enter} /></>;
}
