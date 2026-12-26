import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { errorText, isNative, type History, type Message, type Person, type Request } from './model';
import { Avatar, Icon, Modal, PersonRow } from './visuals';
import { CallHistoryEntry, ChatCalls, useCallHistory } from './chat-calls';

const modes = [['Message', 'mail'], ['Link', 'link'], ['Chat', 'chat'], ['File', 'file']] as const;
type ChatViewport = { ime: boolean; bottom: number };
const chatViewport = registerPlugin<{
    chatViewport(): Promise<ChatViewport>;
    addListener(name: 'chatViewportChanged', listener: (value: ChatViewport) => void): Promise<PluginListenerHandle>;
}>('OdigoInfo');
type Mode = typeof modes[number][0];

function webLink(value: string) {
    try {
        const url = new URL(value);
        return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
    } catch { return ''; }
}

function savedDraft<T>(key: string, fallback: T): T {
    if (!isNative) return fallback;
    try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback; }
    catch { return fallback; }
}

function storeDraft(key: string, value: unknown) {
    if (!isNative) return;
    try {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify(value));
    } catch { /* Draft remains available in the current view. */ }
}

export function Communication({ initial, people, api, close, refresh, owner, sendWithEnter }: { initial?: Person; people: Person[];
    api: Request; close: () => void; refresh: () => void; owner: string; sendWithEnter: boolean }) {
    const draftKey = 'odigo-compose:' + owner + ':' + (initial?.id ?? 'new');
    const [saved] = useState(() => savedDraft<{body: string; url: string; mode: Mode; attempts: [string, string][]; recipients: Person[]} | null>(draftKey, null));
    const [recipients, setRecipients] = useState<Person[]>(saved?.recipients ?? (initial ? [initial] : []));
    const [adding, setAdding] = useState(false);
    const [mode, setMode] = useState<Mode>(saved?.mode ?? 'Message');
    const [text, setText] = useState(saved?.body ?? '');
    const [url, setUrl] = useState(saved?.url ?? '');
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const attempts = useRef(new Map(saved?.attempts));
    const submitting = useRef(false);
    useEffect(() => {
        if (!submitting.current) {
            storeDraft(draftKey, text || url ? {body: text, url, mode, recipients, attempts: [...attempts.current]} : null);
        }
    }, [draftKey, text, url, mode, recipients]);

    async function send(event: FormEvent) {
        event.preventDefault();
        if (submitting.current || !recipients.length || mode === 'Chat' || mode === 'File') return;
        const link = mode === 'Link' ? webLink(url) : '';
        if (mode === 'Link' && !link) { setNote('Enter a valid HTTP or HTTPS link.'); return; }
        const body = [link, text.trim()].filter(Boolean).join('\n');
        if (!body || body.length > 1000) { setNote('Enter a message of up to 1,000 characters.'); return; }
        setNote('');
        submitting.current = true;
        setBusy(true);
        let remaining = recipients;
        try {
            for (const person of recipients) {
                const key = JSON.stringify([person.id, body]);
                const id = attempts.current.get(key) ?? crypto.randomUUID();
                attempts.current.set(key, id);
                storeDraft(draftKey, {body: text, url, mode, recipients: remaining, attempts: [...attempts.current]});
                await api('messages', { to: person.id, text: body, requestId: id });
                remaining = remaining.filter(row => row.id !== person.id);
                setRecipients(remaining);
                storeDraft(draftKey, remaining.length ? {body: text, url, mode, recipients: remaining, attempts: [...attempts.current]} : null);
            }
            setText('');
            setUrl('');
            close();
        } catch (error) {
            setNote(errorText(error));
        } finally {
            submitting.current = false;
            setBusy(false);
            refresh();
        }
    }

    return <Modal title="Communication Center" className="communication" close={() => { if (!busy) close(); }}
        header={<header className="topbar">
            <img className="brand" src={import.meta.env.BASE_URL + 'wordmark.png'} alt="Odigo" />
            <div className="header-actions">
                <button className="icon-button" type="button" aria-label="Return to messages" disabled={busy} onClick={close}>
                    <Icon name="mail" />
                </button>
                <button className="icon-button" type="button" aria-label="Choose recipients" disabled={busy}
                    onClick={() => setAdding(!adding)}><Icon name="contact" /></button>
            </div>
        </header>}>
        <form onSubmit={send} className="compose">
            <div className="recipient-line">
                <span>To</span>
                <div className="recipients">
                    {recipients.map(person => <button key={person.id} type="button" disabled={busy}
                        aria-label={`Remove ${person.name}`}
                        onClick={() => setRecipients(rows => rows.filter(row => row.id !== person.id))}>
                        {person.name} ×
                    </button>)}
                    {!recipients.length && <span className="hint">Choose recipients</span>}
                </div>
                <button className="icon-button" type="button" aria-expanded={adding} aria-label="Add recipients"
                    disabled={busy} onClick={() => setAdding(!adding)}><Icon name="add" /></button>
            </div>
            {adding && <div className="recipient-choices">
                {people.filter(person => !recipients.some(row => row.id === person.id)).map(person =>
                    <PersonRow key={person.id} person={person} open={() => {
                        setRecipients([...recipients, person]); setAdding(false);
                    }} />)}
                {!people.some(person => !recipients.some(row => row.id === person.id)) && <p>No other recipients available.</p>}
            </div>}
            <div className="compose-tabs" aria-label="Communication modes">
                {modes.map(([key, symbol]) => <button key={key} type="button" aria-pressed={mode === key} disabled={busy}
                    onClick={() => { setMode(key); setNote(''); }}><Icon name={symbol} />{key}</button>)}
            </div>
            <div className="compose-editor">
                {mode === 'Link' && <label>URL<input type="url" value={url} onChange={event => setUrl(event.target.value)}
                    required disabled={busy} placeholder="https://" /></label>}
                {mode === 'Chat' && <>
                    <label>Send<select disabled><option>Chat Invitation</option></select></label>
                    <label>Room name<input placeholder="My Room" disabled /></label>
                </>}
                {mode === 'File' && <label>File<input type="file" disabled /></label>}
                {(mode === 'Chat' || mode === 'File') && <p className="compose-note">
                    {mode === 'Chat' ? 'Chat invitations require a chat-room service.' : 'File sharing requires an upload service.'}
                </p>}
                {mode === 'Message' && <div className="format-bar" aria-label="Message formatting">
                    <select aria-label="Font" disabled><option>Arial</option></select>
                    <select aria-label="Size" disabled><option>12</option></select>
                    <button type="button" disabled aria-label="Bold"><b>B</b></button>
                    <button type="button" disabled aria-label="Italic"><i>I</i></button>
                    <button type="button" disabled aria-label="Text color">A</button>
                </div>}
                <label>{mode !== 'Message' && 'Message (optional)'}
                    <textarea aria-label="Message" maxLength={1000} enterKeyHint={sendWithEnter ? 'send' : 'enter'} value={text} onChange={event => setText(event.target.value)}
                        placeholder={mode === 'Message' ? 'Write a message…' : ''} disabled={busy || mode === 'Chat' || mode === 'File'}
                        onKeyDown={event => {
                            if (sendWithEnter && event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                                event.preventDefault();
                                event.currentTarget.form?.requestSubmit();
                            }
                        }} />
                </label>
            </div>
            {note && <p role="alert">{note}</p>}
            <div className="dialog-actions">
                <button type="button" className="metal-button" onClick={close} disabled={busy}>Cancel</button>
                <button type="submit" className="metal-button send-button" disabled={busy || !recipients.length || mode === 'Chat' || mode === 'File'}>
                    <Icon name={mode === 'Link' ? 'link' : 'send'} />{mode === 'Message' ? 'Send' : mode === 'Link' ? 'Send Link' : mode === 'Chat' ? 'Send Invite' : 'Send File'}
                </button>
            </div>
        </form>
    </Modal>;
}

const emoticons = [
    [':)', '🙂', 'Smile'], [';)', '😉', 'Wink'], ['<3', '❤️', 'Heart'],
] as const;

const androidEmoticons = [
    ...emoticons,
    ['😂', '😂', 'Laugh'], ['😍', '😍', 'Heart eyes'], ['😘', '😘', 'Kiss'],
    ['😎', '😎', 'Cool'], ['🤔', '🤔', 'Thinking'], ['😮', '😮', 'Surprised'],
    ['😢', '😢', 'Sad'], ['😡', '😡', 'Angry'], ['🙈', '🙈', 'See-no-evil monkey'],
    ['👍', '👍', 'Thumbs up'], ['👋', '👋', 'Wave'], ['🙏', '🙏', 'Folded hands'],
    ['🎉', '🎉', 'Party'], ['🔥', '🔥', 'Fire'], ['✨', '✨', 'Sparkles'],
] as const;

function messageLine(line: string) {
    const link = webLink(line);
    if (link) return <a href={link} target="_blank" rel="noopener noreferrer">{line}</a>;
    return line.split(/(\s+)/).map((token, index) => {
        const icon = emoticons.find(([key]) => key === token);
        return icon ? <span key={index} role="img" aria-label={icon[2]}>{icon[1]}</span> : token;
    });
}
function mergeMessages(previous: Message[], next: Message[]) {
    return [...new Map([...previous, ...next].map(message => [message.id, message])).values()].sort((a, b) => a.id - b.id);
}
function sizeChatField(field: HTMLTextAreaElement) {
    field.style.height = '0px';
    field.style.height = (field.scrollHeight + field.offsetHeight - field.clientHeight) + 'px';
}

export function Conversation({ peer, owner, latest, api, close, compose, refresh, discover, details, sendWithEnter, onRead }: {
    peer: Person; owner: string; latest: number; api: Request; close: () => void; compose: () => void; refresh: () => void;
    discover: () => void; details: () => void; sendWithEnter: boolean; onRead: (peer: string) => void }) {
    const android = Capacitor.getPlatform() === 'android';
    const [messages, setMessages] = useState<Message[]>([]);
    const [before, setBefore] = useState<number | null>(null);
    const [ready, setReady] = useState(false);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const draftKey = 'odigo-chat:' + owner + ':' + peer.id;
    const [saved] = useState(() => savedDraft<{draft: string; attempt: { text: string; id: string } | null} | null>(draftKey, null));
    const [draft, setDraft] = useState(saved?.draft ?? '');
    const [sending, setSending] = useState(false);
    const [sendError, setSendError] = useState('');
    const sendAttempt = useRef(saved?.attempt ?? null);
    const submitting = useRef(false);
    useEffect(() => { storeDraft(draftKey, draft ? {draft, attempt: sendAttempt.current} : null); }, [draftKey, draft]);
    const field = useRef<HTMLTextAreaElement>(null);
    const imageInput = useRef<HTMLInputElement>(null);
    const [selectedImage, setSelectedImage] = useState<File | null>(null);
    const [imagePreview, setImagePreview] = useState('');
    const list = useRef<HTMLDivElement>(null);
    const pinned = useRef(true);
    const [actionsOpen, setActionsOpen] = useState(false);
    const swipeStart = useRef<{ id: number; x: number; y: number } | null>(null);
    const enterSends = sendWithEnter && (isNative || !window.matchMedia('(pointer: coarse)').matches);
    const newest = messages.at(-1)?.id;
    const readThrough = useRef(0);

    useEffect(() => {
        if (!selectedImage) {
            setImagePreview('');
            return;
        }
        const url = URL.createObjectURL(selectedImage);
        setImagePreview(url);
        return () => URL.revokeObjectURL(url);
    }, [selectedImage]);

    useEffect(() => {
        const controller = new AbortController();
        api<History>('history', { peer: peer.id }, controller.signal).then(page => {
            setMessages(rows => mergeMessages(rows, page.messages));
            if (!ready) setBefore(page.historyBefore);
            setReady(true);
            setError('');
        }, err => { if (!controller.signal.aborted) setError(errorText(err)); });
        return () => controller.abort();
        // New activity refreshes the newest page. Older pages stay merged.
    }, [api, peer.id, latest]);

    useEffect(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; }, [newest]);
    useLayoutEffect(() => {
        const history = list.current;
        const nearBottom = android ? pinned.current : history && history.scrollHeight - history.scrollTop - history.clientHeight < 80;
        if (field.current) sizeChatField(field.current);
        if (history && nearBottom) history.scrollTop = history.scrollHeight;
    }, [draft]);
    useEffect(() => {
        const dialog = list.current?.closest('dialog');
        if (!dialog) return;
        const viewport = window.visualViewport;
        let frame = 0;
        let native: ChatViewport | undefined;
        let listener: PluginListenerHandle | undefined;
        let disposed = false;
        let width = window.innerWidth;
        let closedBottom = window.innerHeight;
        const history = list.current;
        const observer = android && history ? new ResizeObserver(() => {
            if (pinned.current) history.scrollTop = history.scrollHeight;
        }) : undefined;
        if (history) observer?.observe(history);
        function resize() {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => {
                if (!dialog) return;
                const history = list.current;
                const nearBottom = android ? pinned.current : history && history.scrollHeight - history.scrollTop - history.clientHeight < 80;
                const top = viewport?.offsetTop ?? 0;
                let height = viewport?.height ?? window.innerHeight;
                if (android) {
                    const focused = document.activeElement === field.current;
                    if (width !== window.innerWidth) {
                        width = window.innerWidth;
                        closedBottom = window.innerHeight;
                    }
                    const ime = native?.ime ?? (focused && (height < window.innerHeight || top + height < closedBottom));
                    if (!ime && !focused) closedBottom = window.innerHeight;
                    if (native?.ime) height = Math.max(0, Math.min(height, native.bottom - top));
                    dialog.toggleAttribute('data-chat-ime', ime);
                }
                dialog.style.setProperty('--chat-height', height + 'px');
                dialog.style.setProperty('--chat-top', top + 'px');
                if (field.current) sizeChatField(field.current);
                if (history && nearBottom) history.scrollTop = history.scrollHeight;
            });
        }
        resize();
        viewport?.addEventListener('resize', resize);
        viewport?.addEventListener('scroll', resize);
        window.addEventListener('resize', resize);
        if (android && Capacitor.isPluginAvailable('OdigoInfo')) {
            let receivedEvent = false;
            void chatViewport.addListener('chatViewportChanged', value => {
                if (disposed) return;
                receivedEvent = true;
                native = value;
                resize();
            }).then(async handle => {
                if (disposed) return handle.remove();
                listener = handle;
                const value = await chatViewport.chatViewport();
                if (!disposed && !receivedEvent) {
                    native = value;
                    resize();
                }
            }).catch(() => { /* Older Android shells use VisualViewport. */ });
        }
        return () => {
            disposed = true;
            void listener?.remove();
            observer?.disconnect();
            cancelAnimationFrame(frame);
            viewport?.removeEventListener('resize', resize);
            viewport?.removeEventListener('scroll', resize);
            window.removeEventListener('resize', resize);
        };
    }, [android]);
    const inbound = messages.findLast(message => message.from === peer.id)?.id ?? 0;
    useEffect(() => {
        let active = true;
        function mark() {
            if (document.hidden || inbound <= readThrough.current) return;
            api('read', { peer: peer.id, through: inbound }).then(() => {
                if (!active) return;
                readThrough.current = Math.max(inbound, readThrough.current);
                onRead(peer.id);
                refresh();
            }).catch(() => {});
        }
        mark();
        document.addEventListener('visibilitychange', mark);
        window.addEventListener('online', mark);
        return () => {
            active = false;
            document.removeEventListener('visibilitychange', mark);
            window.removeEventListener('online', mark);
        };
    }, [api, inbound, peer.id, refresh, onRead]);

    async function older() {
        if (!before || loading) return;
        setLoading(true);
        try {
            const page = await api<History>('history', { before, peer: peer.id });
            setMessages(rows => mergeMessages(rows, page.messages));
            setBefore(page.historyBefore);
        } catch (err) { setError(errorText(err)); }
        finally { setLoading(false); }
    }
    async function sendDirect(event: FormEvent) {
        event.preventDefault();
        const text = draft.trim();
        if (!text || submitting.current) return;
        const id = sendAttempt.current?.text === text ? sendAttempt.current.id : crypto.randomUUID();
        sendAttempt.current = { text, id };
        storeDraft(draftKey, {draft, attempt: sendAttempt.current});
        submitting.current = true;
        setSending(true); setSendError('');
        try {
            await api('messages', { to: peer.id, text, requestId: id });
            setDraft('');
            sendAttempt.current = null;
            storeDraft(draftKey, null);
            refresh();
        } catch (err) { setSendError(errorText(err)); }
        finally { submitting.current = false; setSending(false); }
    }
    function insertToken(token: string) {
        const input = field.current;
        if (!input) return;
        const { selectionStart, selectionEnd } = input;
        const prefix = selectionStart > 0 && /\S$/.test(draft.slice(0, selectionStart)) ? ' ' : '';
        const insertion = prefix + token + ' ';
        const next = draft.slice(0, selectionStart) + insertion + draft.slice(selectionEnd);
        if (next.length > 1000) return;
        setDraft(next);
        input.focus();
        requestAnimationFrame(() => input.setSelectionRange(selectionStart + insertion.length, selectionStart + insertion.length));
    }
    const { history: calls, read: readCall } = useCallHistory(api, peer.id, android);
    const [showEmoticons, setShowEmoticons] = useState(false);
    const emoticonButtons = (android ? androidEmoticons : emoticons).map(([token, symbol, title]) =>
        <button className="metal-button" key={token} type="button" disabled={sending}
            aria-label={title} onClick={() => {
                insertToken(token);
                if (android) setShowEmoticons(false);
            }}>
            <span aria-hidden="true">{symbol}</span>
        </button>);
    const communicationButton = <button className="metal-button" type="button" disabled={sending}
        aria-label="Communication Center" title="Communication Center" onClick={compose}>
        <Icon name="mail" size={android ? 20 : 16} />{!android && ' Communication Center'}
    </button>;
    const messageField = <textarea aria-label="Type a message" placeholder="Type a message" ref={field} maxLength={1000}
        rows={android ? 1 : 2} enterKeyHint={enterSends ? 'send' : 'enter'} autoCapitalize="sentences" spellCheck
        value={draft} onChange={event => setDraft(event.target.value)} readOnly={sending}
        onKeyDown={event => {
            if (enterSends && event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
            }
        }} />;
    const sendButton = <button className="metal-button" type="submit" aria-label="Send message" disabled={sending || !draft.trim()}
        onMouseDown={event => { if (document.activeElement === field.current) event.preventDefault(); }}>
        <Icon name="send" />
    </button>;
    return <Modal title={peer.name} className="conversation" close={close}
        titleIcon={<span className="chat-title-avatar"><Avatar person={peer} size={30} /></span>}>
        <div className="dialog-body">
            <div className="message-history" ref={list}
                onScroll={android ? event => {
                    const history = event.currentTarget;
                    pinned.current = history.scrollHeight - history.scrollTop - history.clientHeight < 80;
                } : undefined}
                onPointerDown={android ? event => {
                    swipeStart.current = null;
                    if (event.pointerType !== 'touch' || !event.isPrimary ||
                        (event.target instanceof Element && event.target.closest('a, button'))) return;
                    swipeStart.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
                } : undefined}
                onPointerCancel={android ? () => { swipeStart.current = null; } : undefined}
                onPointerUp={android ? event => {
                    const start = swipeStart.current;
                    swipeStart.current = null;
                    if (!start || start.id !== event.pointerId) return;
                    const left = start.x - event.clientX;
                    const vertical = Math.abs(event.clientY - start.y);
                    if (left < 80 || left <= 2 * vertical || window.getSelection()?.toString()) return;
                    const dialog = event.currentTarget.closest('dialog');
                    if (!dialog || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                        close();
                        return;
                    }
                    if (dialog.getAnimations().some(animation => animation.id === 'chat-swipe-close')) return;
                    const slide = dialog.animate(
                        [{ transform: 'translateX(0)' }, { transform: 'translateX(-100vw)' }],
                        { duration: 220, easing: 'ease-in', fill: 'forwards' },
                    );
                    slide.id = 'chat-swipe-close';
                    void slide.finished.then(() => { if (dialog.open && dialog.isConnected) close(); }, () => {});
                } : undefined}>
                {before && <button className="metal-button" disabled={loading} onClick={older}>Earlier messages</button>}
                {android && error && <p role="alert">{error}</p>}
                {ready && messages.length === 0 && calls.length === 0 && <p>No messages yet.</p>}
                {[
                    ...messages.map(message => ({ key: 'message-' + message.id, at: new Date(message.at).getTime(), message })),
                    ...calls.map(call => ({ key: 'call-' + call.id, at: call.created, call })),
                ].sort((a, b) => a.at - b.at).map(entry => 'call' in entry ?
                    <CallHistoryEntry key={entry.key} call={entry.call} owner={owner} read={readCall} /> :
                    <div key={entry.key} className={`bubble ${entry.message.from === owner ? 'outgoing' : ''}`}>
                        {entry.message.text.split('\n').map((line, i) => <div key={i}>{messageLine(line || ' ')}</div>)}
                        <time dateTime={entry.message.at}>{new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit' }).format(entry.at)}</time>
                    </div>)}
            </div>
            {!android && error && <p role="alert">{error}</p>}
            <form className="direct-message" onSubmit={sendDirect}>
                <div className="direct-actions" id={android ? 'chat-actions' : undefined}
                    data-expanded={android && actionsOpen ? '' : undefined}>
                    <button type="button" className="metal-button" onClick={discover} aria-label="Discover" title="Discover">
                        {android ? <Icon name="discover" size={20} /> : '‹ Discover'}
                    </button>
                    <button type="button" className="metal-button" onClick={details} aria-label="Details" title="Details">
                        {android ? <Icon name="profile" size={20} /> : 'Details'}
                    </button>
                    {android && communicationButton}
                    {android && <button className="metal-button" type="button" aria-label="Choose image"
                        title="Choose image" onClick={() => imageInput.current?.click()}>
                        <Icon name="image" size={20} />
                    </button>}
                    {android && <ChatCalls peer={peer.id} />}
                    {!android && <>{emoticonButtons}{communicationButton}</>}
                </div>
                {android && <input ref={imageInput} type="file" accept="image/*" hidden onChange={event => {
                    const image = event.currentTarget.files?.[0];
                    if (image?.type.startsWith('image/')) setSelectedImage(image);
                    event.currentTarget.value = '';
                }} />}
                {android && (selectedImage || showEmoticons || sendError) && <div className="chat-composer-extras">
                    {selectedImage && <div className="chat-image-preview">
                        {imagePreview && <img src={imagePreview} alt={selectedImage.name} />}
                        <button className="icon-button" type="button" aria-label="Remove image"
                            onClick={() => setSelectedImage(null)}><Icon name="close" size={18} /></button>
                        <span>Image preview only. Upload is not available.</span>
                    </div>}
                    {showEmoticons && <div className="composer-picker" role="group" aria-label="Emoticons">
                        {emoticonButtons}
                    </div>}
                    {sendError && <p role="alert">{sendError}</p>}
                </div>}
                <div className="direct-input">
                    {android ? <div className="android-composer">
                        <button className="metal-button composer-emoticons" type="button" aria-label="Emoticons"
                            aria-expanded={showEmoticons} disabled={sending}
                            onClick={() => setShowEmoticons(open => !open)}>
                            <Icon name="smile" size={22} />
                        </button>
                        <button className="metal-button composer-more" type="button" aria-label="Chat actions"
                            aria-controls="chat-actions" aria-expanded={actionsOpen}
                            onClick={() => setActionsOpen(open => !open)}>⋯</button>
                        {messageField}
                        {sendButton}
                    </div> : <>{messageField}{sendButton}</>}
                </div>
                {!android && sendError && <p role="alert">{sendError}</p>}
            </form>
        </div>
    </Modal>;
}
