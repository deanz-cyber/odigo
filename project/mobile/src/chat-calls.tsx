import { useEffect, useRef, useState } from 'react';
import type { Room, Track } from 'livekit-client';
import { ApiError, errorText, type Request } from './model';
import { Icon } from './visuals';

type Call = { id: string; from: string; state: 'ringing' | 'accepted' };
type CallStatus = { call: Call | null };
type JoinInfo = { url: string; token: string };

export function ChatCalls({ api, peer, owner }: { api: Request; peer: string; owner: string }) {
    const [call, setCall] = useState<Call | null>(null);
    const [available, setAvailable] = useState(false);
    const [room, setRoom] = useState<Room | null>(null);
    const [camera, setCamera] = useState(false);
    const [mic, setMic] = useState(false);
    const [audioBlocked, setAudioBlocked] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const media = useRef<HTMLDivElement>(null);
    const current = useRef<Call | null>(null);
    const revision = useRef(0);
    const acceptedId = call?.state === 'accepted' ? call.id : undefined;

    useEffect(() => {
        const controller = new AbortController();
        let timer: number;
        async function poll() {
            const requested = revision.current;
            try {
                const result = await api<CallStatus>('mobile/calls', { peer, action: 'status' }, controller.signal);
                if (!controller.signal.aborted && requested === revision.current) {
                    current.current = result.call;
                    setCall(result.call);
                    setAvailable(true);
                }
            } catch (cause) {
                if (!current.current && cause instanceof ApiError && [403, 404, 503].includes(cause.status)) {
                    if (!controller.signal.aborted) setAvailable(false);
                    return;
                }
                // Keep an active call on transient signaling errors; retry below.
            }
            if (!controller.signal.aborted) timer = window.setTimeout(poll, 2000);
        }
        void poll();
        return () => {
            controller.abort();
            window.clearTimeout(timer);
            if (current.current) {
                void api('mobile/calls', { peer, action: 'end', id: current.current.id }).catch(() => {});
            }
        };
    }, [api, peer]);

    useEffect(() => {
        if (!acceptedId) return;
        const controller = new AbortController();
        const elements = new Map<Track, HTMLMediaElement>();
        let connection: Room | undefined;
        function attach(track: Track, local = false) {
            if (controller.signal.aborted || !media.current || elements.has(track)) return;
            const element = track.attach();
            element.muted = local;
            elements.set(track, element);
            media.current.append(element);
        }
        function detach(track: Track) {
            const element = elements.get(track);
            if (!element) return;
            track.detach(element);
            element.remove();
            elements.delete(track);
        }
        async function join() {
            try {
                const { Room: LiveKitRoom, RoomEvent } = await import('livekit-client');
                const { url, token } = await api<JoinInfo>('mobile/calls', { peer, action: 'join', id: acceptedId }, controller.signal);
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
                connection.on(RoomEvent.Disconnected, () => {
                    if (!controller.signal.aborted) {
                        setRoom(null);
                        setError('Call disconnected. End the call before trying again.');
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
        };
    }, [acceptedId, api, peer]);

    async function signal(action: 'invite' | 'accept' | 'end') {
        setBusy(true);
        setError('');
        revision.current++;
        try {
            const result = await api<CallStatus>('mobile/calls', { peer, action, id: call?.id });
            current.current = result.call;
            setCall(result.call);
        } catch (cause) {
            setError(errorText(cause));
        } finally {
            revision.current++;
            setBusy(false);
        }
    }

    async function toggle(device: 'camera' | 'mic') {
        if (!room) return;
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

    const incoming = call?.state === 'ringing' && call.from !== owner;
    const micLabel = !available ? 'Voice calls unavailable' : room ? (mic ? 'Mute microphone' : 'Unmute microphone') : 'Start voice call';
    const cameraLabel = !available ? 'Video calls unavailable' : camera ? 'Turn camera off' : 'Turn camera on';
    return <>
        <button type="button" className="metal-button" aria-label={micLabel} title={micLabel}
            aria-pressed={room ? mic : undefined} disabled={!available || busy || Boolean(call && !room)}
            onClick={() => void (room ? toggle('mic') : signal('invite'))}>
            <Icon name="microphone" size={20} />
        </button>
        <button type="button" className="metal-button" aria-label={cameraLabel} title={cameraLabel}
            aria-pressed={camera} disabled={busy || !room} onClick={() => void toggle('camera')}>
            <Icon name="video" size={20} />
        </button>
        <div className="chat-call-controls">
            {incoming && <button type="button" className="metal-button" disabled={busy} onClick={() => void signal('accept')}>Accept call</button>}
            {call && <button type="button" className="metal-button" disabled={busy} onClick={() => void signal('end')}>{incoming ? 'Decline' : 'End call'}</button>}
            {call?.state === 'ringing' && !incoming && <span role="status">Calling…</span>}
            {acceptedId && !room && !error && <span role="status">Connecting…</span>}
            {room && audioBlocked && <button type="button" className="metal-button" onClick={() => void room.startAudio().catch(cause => setError(errorText(cause)))}>Enable audio</button>}
            <div className="chat-call-media" ref={media} />
            {error && <span role="alert">{error}</span>}
        </div>
    </>;
}
