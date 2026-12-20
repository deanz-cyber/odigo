async function loadSite() {
    const response = await fetch('/api/site');
    if (!response.ok) return;
    const site = await response.json();

    const headline = document.getElementById('headline');
    if (site.headline && site.headline !== 'Find people. Start a conversation.') {
        headline.textContent = 'Odigo Messenger — ' + site.headline;
    }
    if (site.intro) document.getElementById('intro').textContent = site.intro;
}
if (document.getElementById("headline")) loadSite().catch(() => {});

const windowsDownload = document.getElementById('windows-download');
if (windowsDownload) fetch(windowsDownload.href, { method: 'HEAD', cache: 'no-store' }).then(response => {
    if (!response.ok || response.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/zip') return;
    windowsDownload.hidden = false;
    document.getElementById('windows-label').hidden = true;
    document.getElementById('windows-unavailable').hidden = true;
}).catch(() => {});

const search = document.getElementById('question-search');
if (search) {
    const groups = document.querySelectorAll('.answers section');
    function filterQuestions() {
        const terms = search.value.trim().toLowerCase().split(/\s+/);
        let total = 0;
        for (const group of groups) {
            let matches = 0;
            for (const item of group.querySelectorAll('details')) {
                const text = (group.querySelector('h2').textContent + ' ' + item.textContent).toLowerCase();
                item.hidden = !terms.every(term => text.includes(term));
                if (!item.hidden) matches++;
            }
            group.hidden = !matches;
            total += matches;
        }
        document.getElementById('question-count').textContent = !search.value.trim() ? '' :
            total ? total + (total === 1 ? ' result' : ' results') : 'No matches. Try “radar”, “contacts” or “Android”.';
    }
    search.addEventListener('input', filterQuestions);
    search.closest('label').hidden = false;
    filterQuestions();
}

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
