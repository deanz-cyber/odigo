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
loadSite().catch(() => {});

const windowsDownload = document.getElementById('windows-download');
fetch(windowsDownload.href, { method: 'HEAD', cache: 'no-store' }).then(response => {
    if (!response.ok || response.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/zip') return;
    windowsDownload.hidden = false;
    document.getElementById('windows-label').hidden = true;
    document.getElementById('windows-unavailable').hidden = true;
}).catch(() => {});
