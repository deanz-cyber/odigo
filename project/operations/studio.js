const messenger = document.getElementById('messenger');
if (messenger) {
    const frame = messenger.querySelector('iframe');
    const expand = document.getElementById('expand-app');
    const signin = document.querySelector('.signin');
    let ready = false;
    window.addEventListener('message', event => {
        if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
        if (event.data?.type === 'odigo-accent' && /^#[0-9a-f]{6}$/i.test(event.data.accent)) messenger.style.setProperty('--glow',event.data.accent);
        if (event.data?.type === 'odigo-topic') {
            for (const button of document.querySelectorAll('[data-topic]')) {
                button.setAttribute('aria-pressed', String(button.dataset.topic === event.data.topic));
            }
        }
        if (event.data?.type !== 'odigo-state') return;
        const {signedIn, preview} = event.data;
        document.getElementById('headline').textContent = signedIn ? 'Quick access' : preview ? 'Try the radar' : 'Join the conversation';
        document.getElementById('guest-tools').hidden = signedIn || !preview;
        document.getElementById('auth-hint').hidden = signedIn || preview;
        document.getElementById('shortcuts').hidden = !signedIn;
        ready = true;
        signin.textContent = event.data.signedIn ? 'Messenger →' : 'Sign in →';
    });
    for (const link of [signin, document.querySelector('.pitch .launch')]) {
        link.addEventListener('click', e => {
            if (!ready || e.ctrlKey || e.metaKey || e.shiftKey) return;
            e.preventDefault();
            messenger.scrollIntoView({block:'center'});
            frame.focus();
            frame.contentWindow.postMessage('odigo-open',location.origin);
        });
    }
    for (const button of document.querySelectorAll('[data-topic],[data-action]')) {
        button.onclick = () => {
            messenger.scrollIntoView({block:'nearest'});
            frame.contentWindow.postMessage({type:'odigo-tool', ...button.dataset}, location.origin);
        };
    }
    function syncSize() {
        const full = !!document.fullscreenElement || messenger.classList.contains('expanded');
        expand.title = full ? 'Exit full screen' : 'Full screen';
        expand.setAttribute('aria-label',expand.title);
        expand.textContent = full ? '×' : '⛶';
    }
    expand.onclick = async () => {
        if (document.fullscreenElement) await document.exitFullscreen();
        else if (messenger.classList.contains('expanded')) messenger.classList.remove('expanded');
        else {
            try { await messenger.requestFullscreen(); }
            catch { messenger.classList.add('expanded'); }
        }
        syncSize();
    };
    document.addEventListener('fullscreenchange',syncSize);
    document.addEventListener('keydown',e => {
        if (e.key === 'Escape') { messenger.classList.remove('expanded'); syncSize(); }
    });
}

const install = document.getElementById('install');
if (install) {
    const button = document.getElementById('install-web');
    const help = document.getElementById('install-help');
    install.hidden = matchMedia('(display-mode: standalone)').matches;
    window.addEventListener('beforeinstallprompt', event => {
        event.preventDefault();
        button.hidden = false;
        help.hidden = true;
        button.onclick = async () => {
            button.hidden = true;
            button.onclick = null;
            help.hidden = false;
            try { await event.prompt(); }
            catch { help.open = true; }
        };
    });
    window.addEventListener('appinstalled', () => { install.hidden = true; });
}
