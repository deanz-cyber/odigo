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
