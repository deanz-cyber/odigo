import { filters, normalizePresenceStatus, presenceStatuses, topics } from './radar-filters.mjs';
import { avatarGalleries, avatarGalleryIndex, avatarSprite, defaultAvatarId, hasGalleryAvatar } from './radar-avatars.mjs?v=3';
import { connectRadarRealtime } from './radar-realtime.mjs?v=sqlite-1';
import { playStartupSound } from './radar-startup-sound.mjs';

const byId = id => document.getElementById(id);
fetch('/api/backend-status')
    .then(async response => {
        const status = await response.json();
        byId('backend-status').textContent = status.supabase ? 'Server još koristi Supabase' :
            (response.ok && status.database === 'sqlite' && status.connected ? 'SQLite veza radi' : 'SQLite baza nije dostupna');
    })
    .catch(() => { byId('backend-status').textContent = 'SQLite baza nije dostupna'; });
let me;
let people = [];
const knownPeople = new Map();
let messages = [];
let selected;
let audioEnabled = true;
playStartupSound(() => audioEnabled);
const narrowView = matchMedia('(max-width: 620px)');
const emoticons = {
    ':)': { file: 'smiling.png', label: 'Osmeh' },
    ';)': { file: 'winking.png', label: 'Namigivanje' },
    '<3': { file: 'heart.png', label: 'Srce' },
};

const themePicker = byId('theme');
const savedTheme = localStorage.getItem('radar-theme');
if (['steel', 'green', 'retro', 'compact', 'odigo-classic'].includes(savedTheme)) {
    themePicker.value = savedTheme;
    document.documentElement.dataset.theme = savedTheme;
}
function updateClassicNavigation() {
    byId('classic-conversations').hidden = themePicker.value !== 'odigo-classic';
}
updateClassicNavigation();
themePicker.addEventListener('change', () => {
    document.documentElement.dataset.theme = themePicker.value;
    localStorage.setItem('radar-theme', themePicker.value);
    updateClassicNavigation();
    radarPage = 0;
    renderRadar();
});

async function api(endpoint, data = {}, token = me?.token, signal) {
    const response = await fetch(`/api/${endpoint}`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(data),
        signal,
    });
    const result = await response.json();
    if (!response.ok) {
        if (response.status === 401 && token && token === me?.token) {
            sessionStorage.removeItem('radar-session');
            window.location.reload();
        }
        throw Object.assign(new Error(result.error), { status: response.status });
    }
    return result;
}

const sounds = {
    GoRadar: { url: '/sound/GoRadar.wav', volume: 1 },
    GoEnd: { url: '/sound/GoEnd.wav', volume: 1 },
    MsgArrived: { url: '/sound/MsgArrived.wav', volume: 1 },
    Button: { url: '/sound/Button.wav', volume: 0.85 },
    WingOpen: { url: '/sound/WingOpen.wav', volume: 1 },
};
const AudioEngine = window.AudioContext ?? window.webkitAudioContext;
let audioContext;
let mediaActivated = false;
let pendingIncomingSound = false;

for (const clip of Object.values(sounds)) {
    clip.bytes = fetch(clip.url).then(response => response.ok ? response.arrayBuffer() : null).catch(() => null);
}

function audioReady() {
    return AudioEngine ? audioContext?.state === 'running' : mediaActivated;
}

function updateSoundControl() {
    const enabled = audioEnabled && audioReady();
    const waiting = audioEnabled && !enabled;
    const button = byId('sound');
    button.setAttribute('aria-pressed', String(enabled));
    button.setAttribute('aria-label', waiting ? 'Aktiviraj zvuk' : 'Zvuk');
    button.title = waiting ? 'Aktiviraj zvuk' : (enabled ? 'Utišaj zvuk' : 'Uključi zvuk');
    if (enabled && pendingIncomingSound) {
        pendingIncomingSound = false;
        void sound('MsgArrived', false);
    }
}

function resumeAudio() {
    if (audioEnabled && audioContext && audioContext.state !== 'running') {
        void audioContext.resume().catch(() => {});
    }
}

function activateAudio() {
    if (AudioEngine && !audioContext) {
        audioContext = new AudioEngine();
        audioContext.addEventListener('statechange', updateSoundControl);
        for (const clip of Object.values(sounds)) {
            clip.sample = clip.bytes.then(bytes => bytes && audioContext.decodeAudioData(bytes)).catch(() => null);
        }
    }
    mediaActivated = true;
    resumeAudio();
    updateSoundControl();
}

function prepareAudio(event) {
    if (event.isTrusted && audioEnabled && !audioReady() && !event.target.closest?.('#sound')) {
        activateAudio();
    }
}

document.addEventListener('pointerup', prepareAudio, { capture: true });
document.addEventListener('click', prepareAudio, { capture: true });
document.addEventListener('keydown', prepareAudio, { capture: true });
document.addEventListener('visibilitychange', () => {
    if (!document.hidden) resumeAudio();
});

function stopSound(file) {
    const clip = sounds[file];
    clip.pending = undefined;
    clip.source?.stop();
    clip.source = undefined;
    clip.player?.pause();
}

async function sound(file, restart = true) {
    const clip = sounds[file];
    if (!audioEnabled) return;
    if (file === 'MsgArrived' && !audioReady()) {
        pendingIncomingSound = true;
        return;
    }
    if (!restart && (clip.pending || clip.source || (clip.player && !clip.player.paused))) return;
    stopSound(file);
    const pending = Symbol();
    clip.pending = pending;
    const sample = clip.sample ? await clip.sample : null;
    if (clip.pending !== pending || !audioEnabled) return;
    clip.pending = undefined;
    if (file === 'MsgArrived' && !audioReady()) {
        pendingIncomingSound = true;
        return;
    }
    if (!sample || audioContext.state !== 'running') {
        clip.player ??= new Audio(clip.url);
        clip.player.volume = clip.volume;
        clip.player.currentTime = 0;
        await clip.player.play().catch(() => {});
        return;
    }
    const source = audioContext.createBufferSource();
    const gain = audioContext.createGain();
    source.buffer = sample;
    gain.gain.value = clip.volume;
    source.connect(gain).connect(audioContext.destination);
    source.onended = () => {
        if (clip.source === source) clip.source = undefined;
        source.disconnect();
        gain.disconnect();
    };
    clip.source = source;
    source.start();
}

document.addEventListener('click', event => {
    if (!event.isTrusted || themePicker.value !== 'odigo-classic') return;
    const control = event.target.closest?.(
        '#classic-tabs .classic-tab:not(:disabled), #radar-go:not(:disabled), #profile-button, #desktop-inbox, #filter-toggle',
    );
    if (control) void sound(control.id === 'filter-toggle' ? 'WingOpen' : 'Button');
});

const conversation = byId('conversation-dialog');
let conversationOrigin;
const unread = new Map();
const readingPeers = new Set();
const archived = new Set();
const pendingArchives = new Set();
const messageIds = new Set();
const notifiedIds = new Set();
let archiveVersion = 0;
let historyBefore;
let latestSyncedId = 0;
let peerHistoryBefore;
let conversationRevision = 0;
const incomingSprite = new Image();
incomingSprite.onload = () => document.documentElement.classList.add('original-envelope');
incomingSprite.src = '/radar-skin/IncomingMsgBlnk.bmp';
let envelopeTimer;

function renderUnread() {
    const count = [...unread.values()].reduce((total, item) => total + item.count, 0);
    const nav = byId('mobile-nav').querySelector('[data-view="conversations"]');
    nav.querySelector('.chat-icon').hidden = count > 0;
    nav.querySelector('.incoming-envelope').hidden = count === 0;
    const label = count ? `Razgovori · nepročitano: ${count}` : 'Razgovori';
    nav.setAttribute('aria-label', label);
    nav.title = label;
    byId('classic-conversations').setAttribute('aria-label', label);
    byId('classic-conversations').title = label;
    byId('desktop-inbox').hidden = count === 0;
    byId('desktop-inbox').setAttribute('aria-label', label);
}

function receiveMessage(message) {
    if (conversation.open && selected?.id === message.from && !document.hidden) {
        byId('dialog-envelope').hidden = false;
        clearTimeout(envelopeTimer);
        envelopeTimer = setTimeout(() => { byId('dialog-envelope').hidden = true; }, 1920);
        return;
    }
    const item = unread.get(message.from);
    if (item) byId('message-status').textContent = `Nepročitane poruke od ${item.name}: ${item.count}`;
}

async function markRead(peer) {
    const item = unread.get(peer);
    if (!item || !messageIds.has(item.latestId) || readingPeers.has(peer)) return;
    readingPeers.add(peer);
    try {
        await api('read', { peer, through: item.latestId });
        void refreshChat();
    } catch (error) {
        if (conversation.open && selected?.id === peer) byId('chat-error').textContent = error.message;
    } finally {
        readingPeers.delete(peer);
    }
}

function markOpenConversationRead() {
    if (conversation.open && selected && !document.hidden) void markRead(selected.id);
}

async function choose(person, origin) {
    selected = person;
    conversationOrigin = origin;
    const revision = ++conversationRevision;
    peerHistoryBefore = undefined;
    updateHistoryControls();
    clearTimeout(envelopeTimer);
    byId('dialog-envelope').hidden = true;
    renderMessages();
    byId('chat-error').textContent = '';
    if (!conversation.open) {
        conversation.returnValue = '';
        conversation.showModal();
    }
    byId('text').focus();
    try {
        const page = await api('history', { peer: person.id });
        if (revision !== conversationRevision || !conversation.open) return;
        peerHistoryBefore = page.historyBefore;
        addMessages(page.messages);
        updateHistoryControls();
        renderMessages();
        markOpenConversationRead();
    } catch (error) {
        if (revision === conversationRevision && conversation.open) byId('chat-error').textContent = error.message;
    }
}

function mobileView(view) {
    const workspace = byId('workspace');
    workspace.dataset.mobileView = view;
    for (const button of byId('mobile-nav').querySelectorAll('[data-view]')) {
        if (button.dataset.view === view) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
    }
    for (const button of byId('classic-tabs').querySelectorAll('[data-view]')) {
        if (button.dataset.view === view) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
    }
    if (!byId('filter-panel').hidden) setFiltersOpen(false);
    window.scrollTo(0, 0);
}

byId('mobile-nav').addEventListener('click', event => {
    const button = event.target.closest('[data-view]');
    if (!button) return;
    if (button.dataset.view === 'conversations' && unread.size) openLatestUnread(button);
    else mobileView(button.dataset.view);
});
byId('desktop-inbox').addEventListener('click', event => openLatestUnread(event.currentTarget));
byId('classic-tabs').addEventListener('click', event => {
    const button = event.target.closest('[data-view]');
    if (button && !button.disabled) mobileView(button.dataset.view);
});
byId('classic-conversations').addEventListener('click', event => {
    if (unread.size) openLatestUnread(event.currentTarget);
    else mobileView('conversations');
});

function openLatestUnread(origin) {
    const id = [...unread.keys()].at(-1);
    const person = knownPeople.get(id);
    if (person) choose(person, origin);
    else mobileView('conversations');
}
byId('close-conversation').addEventListener('click', () => conversation.close());
byId('conversation-radar').addEventListener('click', () => {
    mobileView('radar');
    conversation.close('radar');
});
conversation.addEventListener('close', () => {
    conversationRevision += 1;
    if (conversation.returnValue === 'radar') byId('radar-go').focus({ preventScroll: true });
    else if (conversationOrigin?.isConnected) conversationOrigin.focus({ preventScroll: true });
});
const profileButton = byId('profile-button');
const profileDialog = byId('profile-dialog');
profileButton.addEventListener('click', () => profileDialog.showModal());
byId('close-profile').addEventListener('click', () => profileDialog.close());
profileDialog.addEventListener('close', () => profileButton.focus({ preventScroll: true }));

function radarGenderIcon(gender) {
    const namespace = 'http://www.w3.org/2000/svg';
    const icon = document.createElementNS(namespace, 'svg');
    icon.classList.add('radar-gender-icon');
    icon.classList.add(gender === 'Muški' ? 'male' : 'female');
    icon.setAttribute('viewBox', '0 0 156 289');

    const shapes = gender === 'Muški'
        ? [
            'M51 31C52 17 69 17 80 20C90 23 98 21 104 18C106 29 102 35 99 40C105 53 101 69 92 79C83 89 68 90 57 82C46 75 41 62 42 49C43 41 46 35 51 31Z',
            'M56 91C47 92 41 98 37 107L23 164C20 175 24 182 32 184C40 186 45 180 47 171L53 145L50 207H106L103 145L110 171C113 180 119 185 127 183C135 181 138 174 134 164L118 106C115 97 107 92 98 91Z',
            'M50 198H106V270C106 282 99 289 89 289C79 289 73 283 73 272V222H68V272C68 283 61 289 51 289C41 289 35 282 35 270L36 207Z',
        ]
        : [
            'M44 39C36 27 28 18 20 20C11 22 8 34 8 45C8 54 4 60 1 63C18 65 31 60 39 51C42 47 44 43 44 39Z',
            'M112 39C120 27 128 18 136 20C145 22 148 34 148 45C148 54 152 60 155 63C138 65 125 60 117 51C114 47 112 43 112 39Z',
            'M43 45C43 27 58 16 78 16C99 16 113 31 113 50C113 72 98 89 78 89C58 89 43 72 43 50Z',
            'M54 94C61 90 69 88 78 88C88 88 98 91 104 97L111 111L138 168C142 177 137 185 129 188C121 190 116 185 113 177L100 145L119 213H36L54 145L39 177C36 185 30 190 22 187C14 184 11 177 15 168L40 109C44 99 48 95 54 94Z',
            'M48 207H108V270C108 282 101 289 91 289C81 289 75 283 75 272V224H69V272C69 283 62 289 52 289C42 289 36 282 36 270V211Z',
        ];
    for (const shape of shapes) {
        const path = document.createElementNS(namespace, 'path');
        path.setAttribute('d', shape);
        icon.append(path);
    }
    return icon;
}

function personAvatar(person, radar = false) {
    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    avatar.setAttribute('aria-hidden', 'true');
    const initialText = Array.from(person.name)[0]?.toLocaleUpperCase() ?? '';
    if (radar && (person.gender === 'Muški' || person.gender === 'Ženski')) {
        avatar.classList.add('radar-gendered');
        avatar.append(radarGenderIcon(person.gender));
    } else if (radar) {
        const figure = document.createElement('span');
        figure.className = 'radar-person';
        const initial = document.createElement('span');
        initial.className = 'radar-initial';
        initial.textContent = initialText;
        avatar.append(initial, figure);
    } else if (person.id || hasGalleryAvatar(person.avatar_id)) {
        const id = hasGalleryAvatar(person.avatar_id) ? person.avatar_id : defaultAvatarId(person.id);
        const sprite = avatarSprite(id);
        avatar.classList.add('gallery-portrait');
        avatar.style.setProperty('--avatar-image', `url('${sprite.image}')`);
        avatar.style.setProperty('--avatar-size', sprite.size);
        avatar.style.setProperty('--avatar-position', sprite.position);
    } else {
        avatar.textContent = initialText;
    }
    return avatar;
}

const avatarDialog = byId('avatar-dialog');
const avatarForm = byId('avatar-form');
const avatarGallery = byId('avatar-gallery');
const avatarOptions = byId('avatar-options');
const resetAvatar = byId('reset-avatar');
let avatarRevision = 0;

avatarGalleries.forEach((gallery, index) => avatarGallery.add(new Option(gallery.name, index)));

function renderAvatarOptions() {
    const gallery = avatarGalleries[avatarGallery.selectedIndex];
    const current = me.avatar_id ?? defaultAvatarId(me.id);
    avatarOptions.style.setProperty('--avatar-columns', gallery.columns);
    const choices = gallery.avatars.map(entry => {
        const option = document.createElement('button');
        option.className = 'avatar-option secondary';
        option.type = 'submit';
        option.value = entry.id;
        option.tabIndex = -1;
        option.setAttribute('aria-label', entry.name);
        option.setAttribute('aria-pressed', String(entry.id === current));
        option.append(personAvatar({ name: me.name, avatar_id: entry.id }));
        return option;
    });
    (choices.find(option => Number(option.value) === current) ?? choices[0]).tabIndex = 0;
    avatarOptions.replaceChildren(avatarOptions.firstElementChild, ...choices);
}

avatarGallery.addEventListener('change', renderAvatarOptions);
avatarOptions.addEventListener('focusin', event => {
    const previous = avatarOptions.querySelector('button[tabindex="0"]');
    if (previous) previous.tabIndex = -1;
    event.target.tabIndex = 0;
});
avatarOptions.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
        event.preventDefault();
        if (!event.repeat) event.target.click();
        return;
    }
    const columns = avatarGalleries[avatarGallery.selectedIndex].columns;
    const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns };
    if (!Object.hasOwn(offsets, event.key)) return;
    event.preventDefault();
    const options = [...avatarOptions.querySelectorAll('button')];
    const current = options.indexOf(event.target);
    const next = current + offsets[event.key];
    if (Math.abs(offsets[event.key]) === 1 && Math.floor(current / columns) !== Math.floor(next / columns)) return;
    options[next]?.focus();
});

function renderOwnAvatar() {
    byId('own-avatar').replaceChildren(personAvatar(me));
}

byId('open-avatar-gallery').addEventListener('click', () => {
    if (!me || avatarDialog.open) return;
    avatarGallery.selectedIndex = avatarGalleryIndex(me.avatar_id ?? defaultAvatarId(me.id));
    renderAvatarOptions();
    byId('avatar-error').textContent = '';
    avatarDialog.showModal();
    avatarOptions.querySelector('button[tabindex="0"]').focus();
});
byId('close-avatar-gallery').addEventListener('click', () => avatarDialog.close());
avatarDialog.addEventListener('cancel', event => {
    if (resetAvatar.disabled) event.preventDefault();
});
avatarDialog.addEventListener('click', event => {
    if (event.target !== avatarDialog || resetAvatar.disabled) return;
    const rect = avatarDialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX >= rect.right || event.clientY < rect.top || event.clientY >= rect.bottom) {
        avatarDialog.close();
    }
});
avatarDialog.addEventListener('contextmenu', event => {
    event.preventDefault();
    if (!resetAvatar.disabled) avatarDialog.close();
});
avatarForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (resetAvatar.disabled || !me || !event.submitter) return;
    const selected = Number(event.submitter.value);
    if (selected !== 0 && !hasGalleryAvatar(selected)) return;
    const avatarId = selected || null;
    if (avatarId === me.avatar_id) {
        avatarDialog.close();
        return;
    }
    avatarGallery.disabled = avatarOptions.disabled = resetAvatar.disabled = byId('close-avatar-gallery').disabled = true;
    byId('avatar-error').textContent = '';
    try {
        const profile = await api('presence', { avatar_id: avatarId });
        avatarRevision += 1;
        me.avatar_id = profile.avatar_id;
        renderOwnAvatar();
        avatarDialog.close();
        void refreshChat();
    } catch (error) {
        byId('avatar-error').textContent = error.message;
    } finally {
        avatarGallery.disabled = avatarOptions.disabled = resetAvatar.disabled = byId('close-avatar-gallery').disabled = false;
        if (avatarDialog.open) event.submitter.focus();
    }
});

function personButton(person, radar = false) {
    const classicRadar = radar && document.documentElement.dataset.theme === 'odigo-classic';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = radar ? 'contact dot' : 'contact';
    if (radar) {
        button.dataset.radarContext = 'search';
    }
    button.setAttribute('aria-pressed', String(selected?.id === person.id));
    const label = person.demo ? `${person.name}, demo profil` : person.name;
    button.setAttribute('aria-label', radar ? `${label}, status ${person.status ?? 'nepoznat'}` : label);
    const details = document.createElement('span');
    const name = document.createElement('strong');
    name.textContent = person.name;
    details.append(name);
    if (!radar) {
        const description = document.createElement('small');
        description.textContent = [person.mood, person.topic, person.demo ? 'Demo' : '']
            .filter(Boolean).join(' · ');
        details.append(description);
    }
    const avatar = personAvatar(person, radar && !classicRadar);
    if (classicRadar) {
        // FUN_00478714 / FUN_004788db: same-domain search figures 4 and 5.
        // MODERN: use the profile portrait when no binary gender is supplied.
        if (person.gender === 'Muški' || person.gender === 'Ženski') {
            avatar.className = 'avatar classic-radar-figure';
            avatar.style.backgroundPositionX = person.gender === 'Ženski' ? '-125px' : '-100px';
        }
        // FUN_004788db draws presence 3, 2, 4, 6 as overlay frames 0–3.
        const status = normalizePresenceStatus(person.status);
        const frame = [3, 2, 4, 6].findIndex(id => presenceStatuses[id - 1].label === status);
        if (frame !== -1) {
            const badge = document.createElement('span');
            badge.className = 'classic-radar-status';
            badge.setAttribute('aria-hidden', 'true');
            badge.style.backgroundPositionX = `${frame * -25}px`;
            button.append(badge);
        }
    }
    button.append(avatar, details);
    if (radar && !classicRadar) {
        const preview = document.createElement('span');
        preview.className = 'radar-avatar-preview';
        preview.hidden = true;
        preview.setAttribute('aria-hidden', 'true');
        preview.append(personAvatar(person));
        button.append(preview);
        let mouseOver = false;
        const updatePreview = () => { preview.hidden = !mouseOver && !button.matches(':focus-visible'); };
        button.addEventListener('pointerenter', event => {
            if (event.pointerType !== 'mouse') return;
            mouseOver = true;
            updatePreview();
        });
        button.addEventListener('pointerleave', () => {
            mouseOver = false;
            updatePreview();
        });
        button.addEventListener('focus', updatePreview);
        button.addEventListener('blur', () => { preview.hidden = !mouseOver; });
    }
    button.addEventListener('click', () => {
        if (classicRadar) {
            byId('radar').querySelector('.dot[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
            button.setAttribute('aria-pressed', 'true');
        }
        void choose(person, button);
    });
    return button;
}

function renderPeople() {
    const others = people.filter(person => person.id !== me.id);
    const term = byId('search').value.trim().toLocaleLowerCase();
    const matching = others.filter(person => [person.name, person.mood, person.topic]
        .some(value => value?.toLocaleLowerCase().includes(term)));
    byId('people').replaceChildren(...matching.map(person => {
        const item = document.createElement('li');
        const button = personButton(person);
        const status = normalizePresenceStatus(person.status);
        if (status) {
            const presence = document.createElement('span');
            presence.className = 'contact-presence';
            presence.textContent = status;
            button.append(presence);
            button.setAttribute('aria-label', `${button.getAttribute('aria-label')}, ${status}`);
        }
        item.append(button);
        return item;
    }));
}

let radarResults = [];
let radarPage = 0;

// prtnrspts.dat (FUN_004ae14e): signed offsets from (89,108).
// MODERN: choose free slots in file order rather than reconstructing the RNG.
const classicRadarSlots = [
    [-17, -48], [-17, -6], [-17, 36], [17, -48], [17, -6],
    [17, 36], [-49, -23], [-49, 15], [49, -23], [49, 15],
].reduce((slots, [offsetX, offsetY]) => {
    const x = 89 + offsetX - 15;
    const y = 108 + offsetY - 18;
    // FUN_004ae325: reject intersecting 30×36 user rectangles.
    if (!slots.some(([left, top]) => Math.abs(x - left) < 30 && Math.abs(y - top) < 36)) {
        slots.push([x, y]);
    }
    return slots;
}, []);

function getRadarPageSize() {
    return document.documentElement.dataset.theme === 'odigo-classic' ? classicRadarSlots.length : 8;
}

function renderRadar() {
    byId('radar').querySelectorAll('.dot').forEach(dot => dot.remove());
    const pageSize = getRadarPageSize();
    const start = radarPage * pageSize;
    const pageResults = radarResults.slice(start, start + pageSize);
    pageResults.forEach((person, index) => {
        const dot = personButton(person, true);
        if (document.documentElement.dataset.theme === 'odigo-classic') {
            const [x, y] = classicRadarSlots[index];
            dot.style.left = `${x}px`;
            dot.style.top = `${y}px`;
        } else {
            const angle = Math.PI * 2 * index / pageResults.length - Math.PI / 3;
            const radius = 29 + index % 2 * 7;
            dot.style.left = `${50 + Math.cos(angle) * radius}%`;
            const vertical = 50 + Math.sin(angle) * radius;
            dot.style.top = `${vertical}%`;
            dot.classList.toggle('preview-below', vertical < 36);
        }
        byId('radar').append(dot);
    });
    const pageCount = Math.ceil(radarResults.length / pageSize);
    byId('radar-previous').disabled = radarPage === 0;
    byId('radar-next').disabled = radarPage + 1 >= pageCount;
    const indicator = byId('radar-page');
    indicator.hidden = pageCount < 2;
    indicator.textContent = `${radarPage + 1} / ${pageCount}`;
    indicator.setAttribute('aria-label', `Strana ${radarPage + 1} od ${pageCount}`);
}

function stepRadar(offset) {
    const nextPage = radarPage + offset;
    if (nextPage < 0 || nextPage * getRadarPageSize() >= radarResults.length) return;
    radarPage = nextPage;
    renderRadar();
}

byId('radar-previous').addEventListener('click', () => stepRadar(-1));
byId('radar-next').addEventListener('click', () => stepRadar(1));

for (const topic of topics) {
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.name = 'topic';
    box.value = topic;
    label.append(box, topic);
    byId('radar-topics').append(label);
}

function criteriaSelect(key, labelText, initialLabel, options) {
    const label = document.createElement('label');
    const select = document.createElement('select');
    select.name = key;
    select.add(new Option(initialLabel, ''));
    for (const option of options) select.add(new Option(option, option));
    label.append(labelText, select);
    return label;
}

for (const [key, [label, any, options]] of Object.entries(filters)) {
    if (key !== 'status') byId('radar-criteria').append(criteriaSelect(key, label, any, options));
    if (key === 'site' || key === 'mood') continue;
    const profileField = criteriaSelect(key, label, 'Nije navedeno', options);
    if (key === 'status') profileField.querySelector('select').value = 'Dostupan';
    byId('profile-criteria').append(profileField);
}

function setFiltersOpen(open) {
    const panel = byId('filter-panel');
    panel.hidden = !open;
    byId('filter-backdrop').hidden = !open;
    const toggle = byId('filter-toggle');
    toggle.setAttribute('aria-expanded', String(open));
    byId('topic-summary').setAttribute('aria-expanded', String(open));
    const label = open ? 'Sakrij kriterijume' : 'Prikaži kriterijume';
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
}

byId('quick-status').replaceChildren(...presenceStatuses.map(({ label }) => new Option(label, label)));

function closeFilters() {
    setFiltersOpen(false);
    byId('filter-toggle').focus();
}

function toggleFilters() {
    const open = byId('filter-panel').hidden;
    setFiltersOpen(open);
    if (open && narrowView.matches) byId('close-filters').focus();
}
byId('filter-toggle').addEventListener('click', toggleFilters);
byId('topic-summary').addEventListener('click', toggleFilters);
byId('close-filters').addEventListener('click', closeFilters);
byId('filter-backdrop').addEventListener('click', closeFilters);
document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !byId('filter-panel').hidden) closeFilters();
});

const filterForm = byId('radar-search');
const topicBoxes = [...filterForm.querySelectorAll('[name="topic"]')];
const radarCriteria = [...byId('radar-criteria').querySelectorAll('select')];
const radarPreferencesKey = 'radar-search-preferences';
const chosenTopics = () => topicBoxes.filter(box => box.checked).map(box => box.value);
const chosenCriteria = () => Object.fromEntries(radarCriteria.map(select => [select.name, select.value]));

function updateTopicSummary() {
    const topics = chosenTopics();
    byId('all-topics').checked = topics.length === 0;
    byId('topic-summary').textContent = topics.length ? topics.join(', ') : 'All Topics';
}

try {
    const saved = JSON.parse(localStorage.getItem(radarPreferencesKey));
    if (Array.isArray(saved?.topics)) {
        for (const box of topicBoxes) box.checked = saved.topics.includes(box.value);
    }
    for (const select of radarCriteria) {
        const value = saved?.criteria?.[select.name];
        if ([...select.options].some(option => option.value === value)) select.value = value;
    }
} catch {
    // Invalid or unavailable storage must not prevent radar search.
}
updateTopicSummary();

filterForm.addEventListener('change', event => {
    if (event.target.id === 'all-topics' && event.target.checked) {
        topicBoxes.forEach(box => { box.checked = false; });
    }
    updateTopicSummary();
    try {
        localStorage.setItem(radarPreferencesKey, JSON.stringify({
            topics: chosenTopics(),
            criteria: chosenCriteria(),
        }));
    } catch {
        // Search still works for the current page if preferences cannot be saved.
    }
});

filterForm.addEventListener('submit', async event => {
    event.preventDefault();
    const go = byId('radar-go');
    if (go.disabled || !me) return;
    const topics = chosenTopics();
    const criteria = chosenCriteria();
    const radar = byId('radar');
    if (narrowView.matches && !byId('filter-panel').hidden) closeFilters();
    go.disabled = true;
    radarResults = [];
    radarPage = 0;
    renderRadar();
    radar.classList.add('scanning');
    byId('presence-count').textContent = 'Radar pretražuje…';
    stopSound('GoEnd');
    void sound('GoRadar');
    const minimumSweep = new Promise(resolve => setTimeout(resolve, 1350));
    try {
        const [results] = await Promise.all([api('radar', { ...criteria, topics }), minimumSweep]);
        radarResults = results;
        for (const person of results) knownPeople.set(person.id, person);
        renderRadar();
        const label = topics.length ? topics.join(', ') : 'All Topics';
        byId('presence-count').textContent = radarResults.length
            ? `${radarResults.length} rezultata · ${label}`
            : `Nema rezultata · ${label}`;
        stopSound('GoRadar');
        void sound('GoEnd');
    } catch {
        await minimumSweep;
        byId('presence-count').textContent = 'Pretraga nije uspela. Pokušaj ponovo.';
    } finally {
        radar.classList.remove('scanning');
        go.disabled = false;
    }
});

function renderMessages() {
    byId('peer').textContent = selected ? selected.name : 'Razgovor';
    byId('peer-avatar').replaceChildren(...(selected ? [personAvatar(knownPeople.get(selected.id) ?? selected)] : []));
    byId('emoticons').hidden = !selected;
    const list = byId('messages');
    list.replaceChildren(...messages
        .filter(message => selected && (message.from === selected.id || message.to === selected.id))
        .map(message => {
            const entry = document.createElement('li');
            entry.className = message.from === me.id ? 'mine' : '';
            for (const part of message.text.split(/(\s+)/)) {
                const icon = Object.hasOwn(emoticons, part) && emoticons[part];
                entry.append(icon ? emoticonImage(icon, part) : document.createTextNode(part));
            }
            return entry;
        }));
    list.scrollTop = list.scrollHeight;
    const lastMessageByPeer = new Map([...unread].map(([peer, item]) => [peer, item.latestId]));
    const recent = [];
    const archive = [];
    for (const message of messages) {
        const peerId = message.from === me.id ? message.to : message.from;
        lastMessageByPeer.set(peerId, Math.max(lastMessageByPeer.get(peerId) ?? 0, message.id));
    }
    for (const [peerId] of [...lastMessageByPeer].sort((first, second) => second[1] - first[1])) {
        const person = knownPeople.get(peerId);
        if (!person) continue;
        const hiddenInArchive = archived.has(peerId);
        const item = conversationRow(person, hiddenInArchive);
        (hiddenInArchive ? archive : recent).push(item);
    }
    byId('no-conversations').hidden = recent.length > 0;
    byId('recent-people').replaceChildren(...recent);
    byId('archived-people').replaceChildren(...archive);
    byId('archived-conversations').hidden = archive.length === 0;
    byId('archive-count').textContent = `(${archive.length})`;
}

function rememberPeerAvatar(peer, name, avatarId) {
    const person = knownPeople.get(peer);
    if (person?.avatar_id === avatarId && person?.name === name) return false;
    knownPeople.set(peer, { ...person, id: peer, name, avatar_id: avatarId });
    return true;
}

function addMessages(rows) {
    let added = false;
    let avatarChanged = false;
    for (const message of rows) {
        const sent = message.from === me.id;
        const peer = sent ? message.to : message.from;
        const name = sent ? message.toName : message.fromName;
        const avatarId = sent ? message.toAvatar : message.fromAvatar;
        avatarChanged = rememberPeerAvatar(peer, name, avatarId) || avatarChanged;
        if (messageIds.has(message.id)) continue;
        messageIds.add(message.id);
        messages.push(message);
        added = true;
    }
    if (added) messages.sort((first, second) => first.id - second.id);
    return added || avatarChanged;
}

function notifyIncoming(rows, firstSync) {
    let incoming = false;
    for (const message of rows) {
        if (notifiedIds.has(message.id) || message.from === me.id) continue;
        notifiedIds.add(message.id);
        const item = unread.get(message.from);
        if (firstSync || !item || message.id > item.latestId) continue;
        receiveMessage(message);
        incoming = true;
    }
    if (incoming) void sound('MsgArrived', false);
}

function applyUnread(items) {
    const changed = items.length !== unread.size || items.some(item =>
        unread.get(item.peer)?.count !== item.count || unread.get(item.peer)?.latestId !== item.latestId ||
        unread.get(item.peer)?.avatar_id !== item.avatar_id);
    if (!changed) return false;
    unread.clear();
    for (const item of items) {
        unread.set(item.peer, item);
        rememberPeerAvatar(item.peer, item.name, item.avatar_id);
    }
    renderUnread();
    return true;
}

function conversationRow(person, hiddenInArchive) {
    const item = document.createElement('li');
    item.className = 'conversation-item';
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'secondary archive-action';
    action.textContent = hiddenInArchive ? 'Vrati' : '×';
    action.title = hiddenInArchive ? 'Vrati razgovor' : 'Arhiviraj razgovor';
    action.setAttribute('aria-label', `${action.title} sa ${person.name}`);
    action.disabled = pendingArchives.has(person.id);
    action.addEventListener('click', async () => {
        pendingArchives.add(person.id);
        action.disabled = true;
        byId('history-error').textContent = '';
        try {
            await api('archive', { peer: person.id, archived: !hiddenInArchive });
            archiveVersion += 1;
            if (hiddenInArchive) archived.delete(person.id);
            else archived.add(person.id);
        } catch (error) {
            byId('history-error').textContent = error.message;
        } finally {
            pendingArchives.delete(person.id);
            renderMessages();
        }
    });
    const contact = personButton(person);
    const unreadCount = unread.get(person.id)?.count;
    if (unreadCount) {
        const badge = document.createElement('span');
        badge.className = 'unread-count';
        badge.textContent = unreadCount;
        contact.append(badge);
        contact.setAttribute('aria-label', `${person.name}, nepročitano: ${unreadCount}`);
    }
    item.append(contact, action);
    return item;
}

function emoticonImage(icon, fallback) {
    const image = document.createElement('img');
    image.className = 'emoticon';
    image.src = `/emoticons/${icon.file}`;
    image.alt = fallback;
    return image;
}

for (const [token, icon] of Object.entries(emoticons)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.title = icon.label;
    button.setAttribute('aria-label', icon.label);
    button.append(emoticonImage(icon, ''));
    button.addEventListener('click', () => {
        const field = byId('text');
        const start = field.selectionStart;
        const end = field.selectionEnd;
        const prefix = start > 0 && !/\s/.test(field.value[start - 1]) ? ' ' : '';
        const insertion = prefix + token + ' ';
        if (field.value.length - (end - start) + insertion.length > field.maxLength) return;
        field.setRangeText(insertion, start, end, 'end');
        field.focus();
    });
    byId('emoticons').append(button);
}

let registering = false;
let syncTimer;
let syncing = false;
let syncQueued = false;
let signingOut = false;
let loadingHistory = false;
let realtime;
let liveUpdates = false;
let pendingSend;
const [genderLabel, , genderOptions] = filters.gender;
const registerGenderField = criteriaSelect('gender', genderLabel, 'Nije navedeno', genderOptions);
const registerGender = registerGenderField.querySelector('select');
byId('register-gender').append(registerGenderField);

function setRegisterMode(enabled) {
    registering = enabled;
    byId('join-title').textContent = enabled ? 'Registracija' : 'Prijava';
    byId('nickname-field').hidden = !enabled;
    byId('nickname').required = enabled;
    byId('register-gender').hidden = !enabled;
    byId('remember-password-field').hidden = enabled;
    byId('password').autocomplete = enabled ? 'new-password' : 'current-password';
    byId('password').minLength = enabled ? 8 : 0;
    byId('join-submit').textContent = enabled ? 'Napravi nalog' : 'Prijavi se';
    byId('join-mode').textContent = enabled ? 'Imam nalog' : 'Registruj se';
    byId('join-error').textContent = '';
    byId('join-notice').textContent = '';
}

async function restoreRememberedPassword() {
    if (!window.radarCredentials) return;
    const skipAutoLogin = sessionStorage.getItem('radar-skip-auto-login');
    if (skipAutoLogin === 'error') {
        byId('join-notice').textContent = 'Automatska prijava nije mogla trajno da se isključi.';
    }
    let credentials;
    try {
        credentials = await window.radarCredentials.load();
    } catch (error) {
        byId('join-notice').textContent = `Sačuvana lozinka nije mogla da se učita: ${error.message}`;
        return;
    }
    if (!credentials) return;
    const { email, password, autoLogin } = credentials;
    byId('email').value = email;
    byId('remember-password').checked = true;
    if (skipAutoLogin || autoLogin === false || new URLSearchParams(location.search).has('manual-login')) {
        byId('password').value = password;
        return;
    }
    try {
        enter(await api('login', { email, password }));
    } catch (error) {
        byId('join-error').textContent = error.message;
        if (error.status === 401) {
            sessionStorage.setItem('radar-skip-auto-login', '1');
            await window.radarCredentials.pauseAutoLogin().catch(() => {});
        } else {
            byId('password').value = password;
        }
    }
}

function showCredentialNotice(message) {
    const notice = byId('credential-notice');
    notice.textContent = message;
    notice.hidden = !message;
}

function updateHistoryControls() {
    byId('older-messages').hidden = !peerHistoryBefore;
    byId('older-messages').disabled = loadingHistory;
    byId('older-conversations').hidden = !historyBefore;
    byId('older-conversations').disabled = loadingHistory;
}

async function refreshChat() {
    if (signingOut || !me) return;
    if (syncing) {
        syncQueued = true;
        return;
    }
    clearTimeout(syncTimer);
    syncing = true;
    syncQueued = false;
    const version = archiveVersion;
    const profileVersion = avatarRevision;
    try {
        const state = await api('sync');
        if (signingOut) return;
        const firstSync = historyBefore === undefined;
        const newRows = [...state.messages];
        if (!firstSync) {
            let before = state.historyBefore;
            while (before && before > latestSyncedId) {
                const page = await api('history', { before });
                newRows.unshift(...page.messages.filter(message => message.id > latestSyncedId));
                before = page.historyBefore;
            }
        }
        if (signingOut) return;
        if (firstSync) {
            historyBefore = state.historyBefore;
            updateHistoryControls();
        }
        const changedPeople = JSON.stringify(people) !== JSON.stringify(state.people);
        if (changedPeople) {
            people = state.people;
            for (const person of people) knownPeople.set(person.id, person);
            const own = knownPeople.get(me.id);
            if (own && avatarRevision === profileVersion && !resetAvatar.disabled && me.avatar_id !== own.avatar_id) {
                me.avatar_id = own.avatar_id;
                renderOwnAvatar();
            }
            const activeIds = new Set(people.map(person => person.id));
            const remaining = radarResults.filter(person => activeIds.has(person.id));
            let radarChanged = remaining.length !== radarResults.length;
            radarResults = remaining.map(person => {
                const updated = knownPeople.get(person.id);
                if (!updated || (updated.gender === person.gender && updated.avatar_id === person.avatar_id &&
                    updated.status === person.status)) {
                    return person;
                }
                radarChanged = true;
                return { ...person, gender: updated.gender, avatar_id: updated.avatar_id, status: updated.status };
            });
            if (radarChanged) {
                radarPage = Math.min(radarPage, Math.max(0, Math.ceil(radarResults.length / getRadarPageSize()) - 1));
                renderRadar();
            }
            renderPeople();
        }
        const changedArchive = version === archiveVersion && !pendingArchives.size &&
            (archived.size !== state.archived.length || state.archived.some(peer => !archived.has(peer)));
        if (changedArchive) {
            archived.clear();
            for (const peer of state.archived) archived.add(peer);
        }
        const unreadChanged = applyUnread(state.unread);
        const newMessages = addMessages(newRows);
        notifyIncoming(newRows, firstSync);
        latestSyncedId = Math.max(latestSyncedId, state.messages.at(-1)?.id ?? 0);
        if (newMessages || changedArchive || changedPeople || unreadChanged || firstSync) renderMessages();
        markOpenConversationRead();
        if (byId('status').textContent !== me.name) byId('status').textContent = me.name;
    } catch {
        byId('status').textContent = 'Veza sa Radar Chat serverom je prekinuta.';
    } finally {
        syncing = false;
        if (!signingOut) syncTimer = setTimeout(refreshChat, syncQueued ? 80 : (liveUpdates ? 12000 : 3000));
    }
}

function enter(profile) {
    me = profile;
    const adminBadge = byId('admin-session-badge');
    adminBadge.hidden = !me.token.startsWith('imp.');
    adminBadge.textContent = adminBadge.hidden ? '' : `Admin prijava kao: ${me.name}`;
    byId('return-to-admin').hidden = adminBadge.hidden;
    byId('logout').textContent = adminBadge.hidden ? 'Odjavi se' : 'Potpuni izlaz iz aplikacije';
    byId('profile-nickname').textContent = me.name;
    renderOwnAvatar();
    sessionStorage.setItem('radar-session', me.token);
    sessionStorage.removeItem('radar-skip-auto-login');
    byId('mood').value = me.mood;
    byId('my-topic').value = me.topic;
    for (const field of byId('profile-criteria').querySelectorAll('select')) field.value = me[field.name];
    byId('quick-status').value = me.status;
    byId('join').hidden = true;
    byId('workspace').hidden = false;
    byId('mobile-nav').hidden = false;
    updateClassicNavigation();
    byId('radar-go').disabled = false;
    if (window.radarCredentials && audioEnabled && !audioReady()) activateAudio();
    else updateSoundControl();
    void refreshChat();
    realtime = connectRadarRealtime({
        updates: (after, signal) => api('updates', { after }, me.token, signal),
        changed: () => { void refreshChat(); },
        connection: connected => {
            const disconnected = liveUpdates && !connected;
            liveUpdates = connected;
            if (disconnected) void refreshChat();
        },
    });
    byId('radar-search').requestSubmit();
}

window.addEventListener('online', () => { void refreshChat(); });
document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void refreshChat();
});

byId('join-mode').addEventListener('click', () => setRegisterMode(!registering));
byId('join').addEventListener('submit', async event => {
    event.preventDefault();
    const submit = byId('join-submit');
    const mode = byId('join-mode');
    if (submit.disabled) return;
    byId('join-error').textContent = '';
    byId('join-notice').textContent = '';
    showCredentialNotice('');
    submit.disabled = mode.disabled = true;
    const email = byId('email').value.trim();
    const password = byId('password').value;
    const remember = !registering && byId('remember-password').checked;
    try {
        const profile = await api(registering ? 'register' : 'login', {
            email,
            password,
            remember,
            ...(registering && { name: byId('nickname').value, gender: registerGender.value }),
        });
        if (window.radarCredentials) {
            try { await window.radarCredentials.clear(); }
            catch (error) { showCredentialNotice(error.message); }
        }
        byId('password').value = '';
        enter(profile);
    } catch (error) {
        byId('join-error').textContent = error.message;
    } finally {
        submit.disabled = mode.disabled = false;
    }
});

async function restoreSession() {
    const token = sessionStorage.getItem('radar-session');
    byId('join-submit').disabled = byId('join-mode').disabled = true;
    try {
        if (token || !new URLSearchParams(location.search).has('manual-login')) {
            try {
                const profile = await api('session?restore=1', {}, token);
                if (profile) {
                    enter(profile);
                    return;
                }
            } catch {
                sessionStorage.removeItem('radar-session');
            }
        }
        await restoreRememberedPassword();
    } finally {
        byId('join-submit').disabled = byId('join-mode').disabled = false;
    }
}
void restoreSession();

async function signOut(returnToAdmin = false) {
    if (signingOut) return;
    signingOut = true;
    clearTimeout(syncTimer);
    realtime?.close();
    byId('logout').disabled = true;
    byId('return-to-admin').disabled = true;
    sessionStorage.removeItem('radar-session');
    sessionStorage.removeItem('odigo-mobile-session');
    if (window.radarCredentials) {
        sessionStorage.setItem('radar-skip-auto-login', '1');
        try { await window.radarCredentials.pauseAutoLogin(); }
        catch { sessionStorage.setItem('radar-skip-auto-login', 'error'); }
    }
    try { await api('logout'); }
    finally {
        if (returnToAdmin) window.location.replace('/admin/?reauth=1');
        else window.location.reload();
    }
}

byId('logout').addEventListener('click', () => signOut());
byId('return-to-admin').addEventListener('click', () => signOut(true));

async function loadHistory(event) {
    const inConversation = event.currentTarget.id === 'older-messages';
    const before = inConversation ? peerHistoryBefore : historyBefore;
    if (loadingHistory || !before) return;
    const errorLabel = byId(inConversation ? 'chat-error' : 'history-error');
    const revision = conversationRevision;
    const peer = inConversation ? selected.id : undefined;
    loadingHistory = true;
    errorLabel.textContent = '';
    updateHistoryControls();
    try {
        const page = await api('history', { before, peer });
        if (inConversation && revision !== conversationRevision) return;
        if (inConversation) peerHistoryBefore = page.historyBefore;
        else historyBefore = page.historyBefore;
        addMessages(page.messages);
        const list = byId('messages');
        const offset = list.scrollHeight - list.scrollTop;
        renderMessages();
        list.scrollTop = list.scrollHeight - offset;
    } catch (error) {
        errorLabel.textContent = error.message;
    } finally {
        loadingHistory = false;
        updateHistoryControls();
    }
}
byId('older-conversations').addEventListener('click', loadHistory);
byId('older-messages').addEventListener('click', loadHistory);

byId('presence').addEventListener('change', async event => {
    if (event.target === themePicker) return;
    const profileError = byId('presence-error');
    const quickStatusError = byId('quick-status-error');
    profileError.textContent = '';
    quickStatusError.textContent = '';
    try {
        const details = Object.fromEntries([...byId('profile-criteria').querySelectorAll('select')]
            .map(select => [select.name, select.value]));
        Object.assign(me, await api('presence', {
            ...details,
            mood: byId('mood').value, topic: byId('my-topic').value,
        }));
        byId('quick-status').value = details.status || 'Dostupan';
        renderPeople();
    } catch (error) {
        const errorLabel = profileDialog.open ? profileError : quickStatusError;
        errorLabel.textContent = error.message;
    }
});

byId('quick-status').addEventListener('change', event => {
    const status = document.querySelector('#profile-criteria select[name="status"]');
    status.value = event.target.value;
    status.dispatchEvent(new Event('change', { bubbles: true }));
});

byId('sound').addEventListener('click', () => {
    if (audioEnabled && !audioReady()) {
        activateAudio();
        return;
    }
    audioEnabled = !audioEnabled;
    if (!audioEnabled) {
        pendingIncomingSound = false;
        for (const file of Object.keys(sounds)) stopSound(file);
    } else {
        activateAudio();
    }
    updateSoundControl();
});
byId('search').addEventListener('input', renderPeople);
byId('compose').addEventListener('submit', async event => {
    event.preventDefault();
    const send = byId('send');
    if (send.disabled || !selected) return;
    const field = byId('text');
    const text = field.value;
    const recipient = selected.id;
    if (pendingSend?.to !== recipient || pendingSend.text !== text) {
        pendingSend = { to: recipient, text, requestId: crypto.randomUUID() };
    }
    send.disabled = true;
    byId('chat-error').textContent = '';
    try {
        await api('messages', pendingSend);
        pendingSend = undefined;
        void sound('Button');
        if (selected?.id === recipient && field.value === text) field.value = '';
        void refreshChat();
    } catch (error) {
        byId('chat-error').textContent = error.message;
    } finally {
        send.disabled = false;
    }
});
