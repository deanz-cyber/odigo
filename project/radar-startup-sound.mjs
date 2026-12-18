export function playStartupSound(isEnabled = () => true) {
    if (!isEnabled()) return;
    const player = new Audio('/sound/LoadClient.wav');
    void player.play().catch(error => {
        if (error.name !== 'NotAllowedError') return;
        function retry(event) {
            if (!event.isTrusted) return;
            document.removeEventListener('click', retry, true);
            document.removeEventListener('keydown', retry, true);
            if (isEnabled()) void player.play().catch(() => {});
        }
        document.addEventListener('click', retry, true);
        document.addEventListener('keydown', retry, true);
    });
}
