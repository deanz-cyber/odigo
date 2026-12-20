const messenger = document.getElementById('messenger');
if (messenger) {
    const frame = messenger.querySelector('iframe');
    const expand = document.getElementById('expand-app');
    const signin = document.querySelector('.signin');
    let ready = false;
    window.addEventListener('message', event => {
        if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
        if (event.data?.type === 'odigo-accent' && /^#[0-9a-f]{6}$/i.test(event.data.accent)) messenger.style.setProperty('--glow',event.data.accent);
        if (event.data?.type !== 'odigo-state') return;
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
