import { registerPlugin } from '@capacitor/core';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Room, Track } from 'livekit-client';
import { ApiError, backendUrl, errorText, type Request } from './model';
import { Avatar, Icon } from './visuals';
import './calls.css';

const nativeCalls = registerPlugin<{
    callOrigin(options: { origin: string }): Promise<void>;
    pendingCall(options: { owner: string }): Promise<{ id?: string }>;
    cancelCallNotice(options: { id: string }): Promise<void>;
    callAudio(options: { active: boolean; speaker: boolean }): Promise<void>;
    callTone(options: { tone: 'incoming' | 'outgoing' | 'connected' | 'ended' | 'busy' | 'off' }): Promise<void>;
    callPreferences(options: { ring: boolean; vibration: boolean }): Promise<void>;
    callNotificationSettings(): Promise<void>;
    callForeground(options: { active: boolean; mic: boolean; camera: boolean }): Promise<void>;
}>('OdigoInfo');

type Mode = 'voice' | 'video';
type Call = { id: string; from: string; to: string; state: 'ringing' | 'accepted'; mode: Mode;
    answered?: number; person?: { name: string; avatar_id: number | null } };
const Calls = createContext<{ available: boolean; modes: Record<Mode, boolean>; occupied: boolean; invite: (peer: string, mode: Mode) => void } | null>(null);

export function ChatCalls({ peer }: { peer: string }) {
    const calls = useContext(Calls);
    return <>{(['voice', 'video'] as const).map(mode => <button key={mode} type="button"
        className="metal-button" aria-label={`Start ${mode} call`} title={`Start ${mode} call`}
        disabled={!calls?.modes[mode] || calls.occupied} onClick={() => calls?.invite(peer, mode)}>
        <Icon name={mode === 'voice' ? 'microphone' : 'video'} size={20} />
    </button>)}</>;
}
type HistoryCall = Omit<Call, 'state'> & {
    state: 'missed' | 'declined' | 'cancelled' | 'ended'; created: number; seen: number; ended: number;
};
type CallStatus = { call: Call | null; recent?: HistoryCall | null; modes?: Record<Mode, boolean> };
const duration = (seconds: number) => new Date(seconds * 1000).toISOString().slice(seconds >= 3600 ? 11 : 14, 19);

export function useCallHistory(api: Request, peer: string, enabled: boolean) {
    const calls = useContext(Calls);
    const occupied = calls?.occupied;
    const available = calls?.available;
    const [history, setHistory] = useState<HistoryCall[]>([]);
    useEffect(() => {
        if (!enabled || !available) return;
        const controller = new AbortController();
        void api<{ calls: HistoryCall[] }>('mobile/calls', { peer, action: 'history' }, controller.signal)
            .then(result => { if (!controller.signal.aborted) setHistory(result.calls); }).catch(() => {});
        return () => controller.abort();
    }, [api, peer, enabled, available, occupied]);
    return { calls, history, read: (id: string) => {
        void api('mobile/calls', { peer, action: 'read', id }).then(() =>
            setHistory(rows => rows.map(row => row.id === id ? { ...row, seen: 1 } : row))).catch(() => {});
    } };
}

export function CallHistoryEntry({ call, owner, read }: {
    call: HistoryCall; owner: string; read: (id: string) => void;
}) {
    const controls = useContext(Calls);
    const direction = call.to === owner ? 'Incoming' : 'Outgoing';
    const failed = { missed: 'Missed call', declined: 'Declined call', cancelled: 'Cancelled call' };
    const unread = call.state === 'missed' && call.to === owner && !call.seen;
    const at = new Date(call.created);
    return <div className="odigo-call-history">
        <span>{call.state === 'ended' ? `${direction} ${call.mode} call` : failed[call.state]}
            {call.answered && ` ? ${duration(Math.max(0, Math.floor((call.ended - call.answered) / 1000)))}`}</span>
        <time dateTime={at.toISOString()}>{at.toLocaleString()}</time>
        {unread && <button type="button" onClick={() => read(call.id)}>New ? Mark read</button>}
        <button type="button" disabled={!controls?.modes[call.mode] || controls.occupied}
            onClick={() => controls?.invite(call.from === owner ? call.to : call.from, call.mode)}>Call again</button>
    </div>;
}
type JoinInfo = { url: string; token: string };

export function CallProvider({ api, owner, enabled, brand, children }: {
    api: Request; owner: string; enabled: boolean; brand: ReactNode; children: ReactNode;
}) {
    const [device] = useState(() => {
        const key = 'odigo-call-device';
        const stored = enabled ? localStorage.getItem(key) : null;
        if (stored) return stored;
        const id = globalThis.crypto.randomUUID?.() ??
            Array.from(globalThis.crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16)).join('-');
        if (enabled) localStorage.setItem(key, id);
        return id;
    });
    const cameraConsent = useRef(false);
    const pending = useRef(false);
    const [speaking, setSpeaking] = useState(false);
    const [visible, setVisible] = useState(!document.hidden);
    const [hiddenControls, setHiddenControls] = useState(false);
    const [remoteVideo, setRemoteVideo] = useState(false);
    const hideTimer = useRef<number>(0);
    const lastReported = useRef<string | undefined>(undefined);
    const [minimized, setMinimized] = useState(false);
    const [reconnecting, setReconnecting] = useState(false);
    const [seconds, setSeconds] = useState(0);
    const [speaker, setSpeaker] = useState(false);
    const facing = useRef<'user' | 'environment'>('user');
    const [call, setCall] = useState<Call | null>(null);
    const [available, setAvailable] = useState(false);
    const [modes, setModes] = useState({ voice: false, video: false });
    const [room, setRoom] = useState<Room | null>(null);
    const [camera, setCamera] = useState(false);
    const [mic, setMic] = useState(false);
    const [audioBlocked, setAudioBlocked] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const overlay = useRef<HTMLDialogElement>(null);
    const media = useRef<HTMLDivElement>(null);
    const revision = useRef(0);
    const peer = call ? (call.from === owner ? call.to : call.from) : undefined;
    const acceptedId = call?.state === 'accepted' ? call.id : undefined;
    const callId = call?.id;

    useEffect(() => {
        const dialog = overlay.current;
        if (!dialog || minimized) return;
        dialog.showModal();
        return () => dialog.close();
    }, [callId, minimized]);

    useEffect(() => {
        if (!enabled) return;
        const controller = new AbortController();
        void nativeCalls.callPreferences(callPreferences(owner)).catch(() => {});
        const backend = new URL(backendUrl('/api/mobile/calls'), window.location.href);
        void nativeCalls.callOrigin({ origin: backend.protocol === 'https:' ? backend.origin : '' }).catch(() => {});
        let timer: number;
        async function poll() {
            const requested = revision.current;
            try {
                let result = await api<CallStatus>('mobile/calls', { action: 'status', device }, controller.signal);
                const offered = result.call;
                if (offered?.state === 'ringing' && offered.to === owner && !document.hidden &&
                    !controller.signal.aborted && requested === revision.current && !pending.current) {
                    const intent = await nativeCalls.pendingCall({ owner }).catch((): { id?: string } => ({}));
                    if (!controller.signal.aborted && requested === revision.current && !pending.current && intent.id === offered.id) {
                        cameraConsent.current = false;
                        result = await api<CallStatus>('mobile/calls',
                            { peer: offered.from, action: 'accept', id: offered.id, mode: 'voice', device }, controller.signal);
                    }
                    void nativeCalls.cancelCallNotice({ id: offered.id }).catch(() => {});
                }
                if (!controller.signal.aborted && requested === revision.current && !pending.current) {
                    if (!result.call) cameraConsent.current = false;
                    if (result.recent?.from === owner && result.recent.id !== lastReported.current) {
                        lastReported.current = result.recent.id;
                        if (result.recent.state === 'declined') {
                            setError('Call declined.');
                            window.setTimeout(() => void nativeCalls.callTone({ tone: 'busy' }).catch(() => {}), 200);
                        }
                        if (result.recent.state === 'missed') setError('No answer.');
                    }
                    setCall(result.call);
                    setAvailable(true);
                    if (result.modes) setModes(result.modes);
                    else if (!offered) setModes({ voice: true, video: true });
                }
            } catch (cause) {
                if (cause instanceof ApiError && [403, 404, 503].includes(cause.status)) {
                    if (!controller.signal.aborted) {
                        setAvailable(false);
                        setModes({ voice: false, video: false });
                    }
                }
                // Keep an active call on transient signaling errors; retry below.
            }
            if (!controller.signal.aborted) timer = window.setTimeout(poll, 2000);
        }
        void poll();
        return () => {
            controller.abort();
            window.clearTimeout(timer);
        };
    }, [api, enabled, device, owner]);

    useEffect(() => {
        const update = () => setVisible(!document.hidden);
        document.addEventListener('visibilitychange', update);
        return () => document.removeEventListener('visibilitychange', update);
    }, []);

    function showControls() {
        setHiddenControls(false);
        window.clearTimeout(hideTimer.current);
        if (remoteVideo && !minimized) hideTimer.current = window.setTimeout(() => setHiddenControls(true), 5000);
    }

    useEffect(() => {
        showControls();
        return () => window.clearTimeout(hideTimer.current);
    }, [remoteVideo, minimized]);

    useEffect(() => {
        if (!call?.answered) return;
        const answered = call.answered;
        const tick = () => setSeconds(Math.max(0, Math.floor((Date.now() - answered) / 1000)));
        tick();
        const timer = window.setInterval(tick, 1000);
        return () => window.clearInterval(timer);
    }, [call?.answered]);

    useEffect(() => {
        if (!acceptedId) return;
        const controller = new AbortController();
        const elements = new Map<Track, HTMLMediaElement>();
        let connection: Room | undefined;
        function attach(track: Track, local = false) {
            if (controller.signal.aborted || !media.current || elements.has(track)) return;
            const element = track.attach();
            element.muted = local;
            element.className = local ? 'odigo-call-self' : 'odigo-call-remote';
            if (element instanceof HTMLVideoElement) element.playsInline = true;
            if (!local && element instanceof HTMLVideoElement) setRemoteVideo(true);
            if (local && element instanceof HTMLVideoElement) {
                element.onpointerdown = down => {
                    element.setPointerCapture(down.pointerId);
                    const bounds = element.getBoundingClientRect();
                    const dx = down.clientX - bounds.left;
                    const dy = down.clientY - bounds.top;
                    element.onpointermove = move => {
                        if (!element.hasPointerCapture(move.pointerId)) return;
                        element.style.right = 'auto';
                        element.style.left = Math.max(0, Math.min(window.innerWidth - bounds.width, move.clientX - dx)) + 'px';
                        element.style.top = Math.max(0, Math.min(window.innerHeight - bounds.height, move.clientY - dy)) + 'px';
                    };
                };
            }
            elements.set(track, element);
            media.current.append(element);
        }
        function detach(track: Track) {
            const element = elements.get(track);
            if (!element) return;
            track.detach(element);
            element.remove();
            elements.delete(track);
            if (element.className === 'odigo-call-remote' && element instanceof HTMLVideoElement) setRemoteVideo(false);
        }
        async function join() {
            try {
                const { Room: LiveKitRoom, RoomEvent } = await import('livekit-client');
                const { url, token } = await api<JoinInfo>('mobile/calls', { peer, action: 'join', id: acceptedId, device }, controller.signal);
                if (controller.signal.aborted) return;
                connection = new LiveKitRoom();
                connection.on(RoomEvent.AudioPlaybackStatusChanged, canPlay => setAudioBlocked(!canPlay));
                connection.on(RoomEvent.TrackSubscribed, track => attach(track));
                connection.on(RoomEvent.TrackUnsubscribed, detach);
                connection.on(RoomEvent.LocalTrackPublished, publication => {
                    if (publication.videoTrack) attach(publication.videoTrack, true);
                });
                connection.on(RoomEvent.LocalTrackUnpublished, publication => {
                    if (publication.videoTrack) detach(publication.videoTrack);
                });
                connection.on(RoomEvent.ActiveSpeakersChanged, speakers =>
                    setSpeaking(speakers.some(person => person.identity !== owner)));
                connection.on(RoomEvent.TrackMuted, (publication, participant) => {
                    if (participant.identity !== owner && publication.kind === 'video') setRemoteVideo(false);
                });
                connection.on(RoomEvent.TrackUnmuted, (publication, participant) => {
                    if (participant.identity !== owner && publication.kind === 'video') setRemoteVideo(true);
                });
                connection.on(RoomEvent.Reconnecting, () => setReconnecting(true));
                connection.on(RoomEvent.Reconnected, () => setReconnecting(false));
                connection.on(RoomEvent.Disconnected, () => {
                    if (!controller.signal.aborted) {
                        setRoom(null);
                        setError('Connection failed. End the call before trying again.');
                    }
                });
                await connection.connect(url, token);
                if (controller.signal.aborted) {
                    await connection.disconnect();
                    return;
                }
                try {
                    await connection.localParticipant.setMicrophoneEnabled(true);
                    if (!controller.signal.aborted) setMic(true);
                } catch {
                    if (!controller.signal.aborted) setError('Microphone unavailable. Check Android permissions and try again.');
                }
                if (!controller.signal.aborted) {
                    setAudioBlocked(!connection.canPlaybackAudio);
                    setRoom(connection);
                    void nativeCalls.callTone({ tone: 'connected' }).catch(() => {});
                    if (cameraConsent.current) {
                        const publication = await connection.localParticipant.setCameraEnabled(true);
                        if (!controller.signal.aborted) setCamera(Boolean(publication));
                    }
                }
            } catch (cause) {
                if (!controller.signal.aborted) setError(errorText(cause));
            }
        }
        void join();
        return () => {
            controller.abort();
            void connection?.disconnect();
            for (const track of elements.keys()) detach(track);
            setRoom(null);
            setCamera(false);
            setMic(false);
            setAudioBlocked(false);
            setReconnecting(false);
            setSpeaker(false);
        };
    }, [acceptedId, api, peer, device, owner]);

    async function signal(action: 'invite' | 'accept' | 'end', target = peer, mode?: Mode) {
        if (!target || pending.current || (action === 'invite' && (!mode || !modes[mode]))) return;
        pending.current = true;
        setBusy(true);
        setError('');
        revision.current++;
        if (action !== 'end') cameraConsent.current = mode === 'video';
        try {
            const result = await api<CallStatus>('mobile/calls', { peer: target, mode, action, id: call?.id, device });
            setCall(result.call);
            setMinimized(false);
            if (action === 'end') {
                cameraConsent.current = false;
                if (acceptedId) void nativeCalls.callTone({ tone: 'ended' }).catch(() => {});
            }
        } catch (cause) {
            if (action !== 'end') cameraConsent.current = false;
            setError(errorText(cause));
        } finally {
            revision.current++;
            pending.current = false;
            setBusy(false);
        }
    }

    async function toggle(device: 'camera' | 'mic') {
        if (!room || (device === 'camera' && !camera && !modes.video)) return;
        setBusy(true);
        setError('');
        try {
            if (device === 'camera') {
                await room.localParticipant.setCameraEnabled(!camera);
                setCamera(!camera);
            } else {
                await room.localParticipant.setMicrophoneEnabled(!mic);
                setMic(!mic);
            }
        } catch (cause) {
            setError(errorText(cause));
        } finally {
            setBusy(false);
        }
    }

    async function flip() {
        const track = room?.localParticipant.getTrackPublication('camera' as import('livekit-client').Track.Source)?.videoTrack;
        if (!track) return;
        const next = facing.current === 'user' ? 'environment' : 'user';
        try {
            await track.restartTrack({ facingMode: next });
            facing.current = next;
        } catch (cause) {
            setError(errorText(cause));
        }
    }

    const incoming = call?.state === 'ringing' && call.from !== owner;
    const tone = visible && call?.state === 'ringing' ? incoming ? 'incoming' : 'outgoing' : 'off';
    useEffect(() => {
        if (!enabled || tone === 'off') return;
        void nativeCalls.callTone({ tone }).catch(() => {});
        return () => { void nativeCalls.callTone({ tone: 'off' }).catch(() => {}); };
    }, [enabled, tone]);

    useEffect(() => {
        if (!enabled || !acceptedId) return;
        void nativeCalls.callAudio({ active: true, speaker: false }).catch(() => {});
        return () => { void nativeCalls.callAudio({ active: false, speaker: false }).catch(() => {}); };
    }, [enabled, acceptedId]);
    useEffect(() => {
        if (room && visible) void nativeCalls.callForeground({ active: true, mic, camera }).catch(() => {});
    }, [room, mic, camera, visible]);

    useEffect(() => {
        if (!room) return;
        return () => { void nativeCalls.callForeground({ active: false, mic: false, camera: false }).catch(() => {}); };
    }, [room]);

    const name = call?.person?.name || 'Odigo';
    const status = incoming ? `Incoming ${call.mode} call` : call?.state === 'ringing' ? 'Ringing?' :
        reconnecting ? 'Reconnecting?' : !room ? 'Connecting?' :
            duration(seconds);
    const control = (label: string, symbol: ReactNode, run: () => void, kind = '', disabled = busy) =>
        <button type="button" className={kind} onClick={run} disabled={disabled}>
            <span aria-hidden="true">{symbol}</span>{label}
        </button>;
    return <Calls.Provider value={{ available, modes, occupied: Boolean(call || busy), invite: (target, mode) => void signal('invite', target, mode) }}>
        {children}
        {!call && error && <button type="button" className="odigo-call-toast" onClick={() => setError('')} role="alert">{error} ?</button>}
        {call && <dialog ref={overlay} className={`odigo-call ${minimized ? 'odigo-call-minimized' : ''} ${room ? 'odigo-call-connected' : ''} ${incoming ? 'odigo-call-incoming' : call.state === 'ringing' ? 'odigo-call-outgoing' : ''} ${remoteVideo ? 'odigo-call-video' : ''} ${speaking ? 'odigo-call-speaking' : ''} ${hiddenControls ? 'odigo-call-controls-hidden' : ''}`}
            aria-label={`Call with ${name}`} onPointerDown={showControls} onCancel={event => {
                event.preventDefault();
                if (acceptedId) setMinimized(true);
            }}>
            <div className="odigo-call-stage" ref={media} />
            {minimized ? <button type="button" onClick={() => setMinimized(false)}>{name} ? {status}</button> : <>
                <header>{brand}{acceptedId && <button type="button" aria-label="Minimize call" onClick={() => setMinimized(true)}>?</button>}</header>
                <div className="odigo-call-person">
                    <div className="odigo-call-radar"><Avatar person={{ id: peer!, avatar_id: call.person?.avatar_id ?? null }} size={160} /></div>
                    <h2>{name}</h2>
                    <p role="status">{status}</p>
                </div>
                <div className="odigo-call-actions">
                    {room && <>
                        {control(mic ? 'Mute' : 'Unmute', <Icon name="microphone" />, () => void toggle('mic'))}
                        {control(camera ? 'Video off' : 'Video on', <Icon name="video" />, () => void toggle('camera'), '', busy || (!camera && !modes.video))}
                        {control(speaker ? 'Earpiece' : 'Speaker', '?))', () => {
                            void nativeCalls.callAudio({ active: true, speaker: !speaker })
                                .then(() => setSpeaker(!speaker)).catch(() => setError('Audio route unavailable.'));
                        })}
                        {control('Flip', '?', () => void flip(), '', busy || !camera)}
                        {audioBlocked && control('Enable audio', '?', () => void room.startAudio().catch(cause => setError(errorText(cause))))}
                    </>}
                    {control(incoming ? 'Decline' : acceptedId ? 'End call' : 'Cancel', '?', () => void signal('end'), 'odigo-call-end')}
                    {incoming && control('Accept', '?', () => void signal('accept', peer, call.mode), 'odigo-call-accept')}
                    {incoming && call.mode === 'video' && control('Audio only', <Icon name="microphone" />, () => void signal('accept', peer, 'voice'))}
                    {error && <p role="alert">{error}</p>}
                </div>
            </>}
        </dialog>}
    </Calls.Provider>;
}

export function CallPreferences({ owner }: { owner: string }) {
    const key = 'odigo-call-preferences:' + owner;
    const [prefs, setPrefs] = useState(() => callPreferences(owner));
    function update(kind: keyof typeof prefs, checked: boolean) {
        const next = { ...prefs, [kind]: checked };
        setPrefs(next);
        localStorage.setItem(key, JSON.stringify(next));
        void nativeCalls.callPreferences(next).catch(() => {});
    }
    return <>
        <label className="check"><input type="checkbox" checked={prefs.ring}
            onChange={event => update('ring', event.target.checked)} /> In-app call sounds</label>
        <label className="check"><input type="checkbox" checked={prefs.vibration}
            onChange={event => update('vibration', event.target.checked)} /> In-app call vibration</label>
        <button className="metal-button" type="button"
            onClick={() => void nativeCalls.callNotificationSettings().catch(() => {})}>Android call notifications</button>
    </>;
}

function callPreferences(owner: string): { ring: boolean; vibration: boolean } {
    try {
        const value = JSON.parse(localStorage.getItem('odigo-call-preferences:' + owner) || '{}');
        return { ring: value.ring !== false, vibration: value.vibration !== false };
    } catch {
        return { ring: true, vibration: true };
    }
}
