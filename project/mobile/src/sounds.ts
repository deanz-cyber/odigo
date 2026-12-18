import { useEffect, useState } from 'react';
import { playStartupSound } from '../../radar-startup-sound.mjs';

const clips = {
    Button: 0.85, WingOpen: 1, GoRadar: 1, GoEnd: 1, MsgArrived: 1,
} as const;
type Clip = keyof typeof clips;
const preference = 'odigo-mobile-sound';
type Track = { sample?: Promise<AudioBuffer | null>; source?: AudioBufferSourceNode;
    player?: HTMLAudioElement; request?: symbol };

class OdigoSounds {
    enabled = localStorage.getItem(preference) !== 'off';
    private tracks = new Map<Clip, Track>();
    private context?: AudioContext;
    private activated = false;
    private pendingMessage = false;

    private track(clip: Clip) {
        let track = this.tracks.get(clip);
        if (!track) { track = {}; this.tracks.set(clip, track); }
        return track;
    }

    private get ready() {
        return this.context ? this.context.state === 'running' : this.activated;
    }

    unlock() {
        if (!this.enabled) return;
        this.activated = true;
        if (!this.context && typeof AudioContext === 'function') {
            try {
                this.context = new AudioContext();
                this.context.addEventListener('statechange', () => this.flushMessage());
            } catch { /* HTMLAudioElement covers browsers without a usable AudioContext. */ }
        }
        if (this.context && !this.ready) void this.context.resume().catch(() => {});
        if (this.context) {
            for (const clip of Object.keys(clips) as Clip[]) this.load(clip, this.context);
        }
        this.flushMessage();
    }

    private load(clip: Clip, context: AudioContext) {
        const track = this.track(clip);
        track.sample ??= fetch('/sound/' + clip + '.wav').then(async response =>
            response.ok ? context.decodeAudioData(await response.arrayBuffer()) : null).catch(() => null);
        return track.sample;
    }

    private flushMessage() {
        if (this.enabled && this.ready && this.pendingMessage) {
            this.pendingMessage = false;
            void this.play('MsgArrived');
        }
    }

    setEnabled(enabled: boolean) {
        this.enabled = enabled;
        localStorage.setItem(preference, enabled ? 'on' : 'off');
        if (enabled) {
            this.unlock();
            void this.play('Button');
        } else {
            this.pendingMessage = false;
            for (const clip of this.tracks.keys()) this.stop(clip);
        }
    }

    stop(clip: Clip) {
        const track = this.tracks.get(clip);
        if (!track) return;
        track.request = undefined;
        track.source?.stop();
        track.source = undefined;
        track.player?.pause();
    }

    async play(clip: Clip) {
        if (!this.enabled) return;
        if (clip === 'MsgArrived' && !this.ready) { this.pendingMessage = true; return; }
        const track = this.track(clip);
        if (clip === 'MsgArrived' && (track.source || track.request || track.player?.paused === false)) return;
        this.stop(clip);
        const request = Symbol();
        track.request = request;
        const context = this.context;
        const sample = context ? await this.load(clip, context) : null;
        if (track.request !== request || !this.enabled) return;
        track.request = undefined;
        if (context?.state === 'running' && sample) {
            const source = context.createBufferSource();
            const gain = context.createGain();
            source.buffer = sample;
            gain.gain.value = clips[clip];
            source.connect(gain).connect(context.destination);
            source.onended = () => {
                if (track.source === source) track.source = undefined;
                source.disconnect();
                gain.disconnect();
            };
            track.source = source;
            source.start();
        } else {
            const player = track.player ??= new Audio('/sound/' + clip + '.wav');
            player.volume = clips[clip];
            player.currentTime = 0;
            await player.play().catch(() => {
                if (clip === 'MsgArrived' && this.enabled) this.pendingMessage = true;
            });
        }
    }
}
const sounds = new OdigoSounds();

export function startOdigoSound() {
    playStartupSound(() => sounds.enabled);
}

export function useOdigoSounds() {
    const [enabled, setEnabled] = useState(sounds.enabled);
    useEffect(() => {
        function activate(event: Event) {
            if (!event.isTrusted) return;
            sounds.unlock();
            if (event.type !== 'click' || !(event.target instanceof Element)) return;
            const control = event.target.closest('button:not(:disabled)');
            if (control && !control.hasAttribute('data-sound-toggle')) {
                void sounds.play(control.hasAttribute('data-wing') ? 'WingOpen' : 'Button');
            }
        }
        for (const type of ['pointerup', 'click', 'keydown']) document.addEventListener(type, activate, true);
        return () => {
            for (const type of ['pointerup', 'click', 'keydown']) document.removeEventListener(type, activate, true);
            sounds.stop('GoRadar');
            sounds.stop('GoEnd');
            sounds.stop('MsgArrived');
        };
    }, []);
    return {
        enabled, sounds,
        toggle() {
            sounds.setEnabled(!sounds.enabled);
            setEnabled(sounds.enabled);
        },
    };
}
