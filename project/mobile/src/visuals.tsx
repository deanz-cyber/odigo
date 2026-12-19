import { useLayoutEffect, useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { avatarSprite, defaultAvatarId } from '../../radar-avatars.mjs';
import { normalizePresenceStatus, presenceStatuses } from '../../radar-filters.mjs';
import { assetUrl, label, statuses, type Person, type Option } from './model';

const strokes = {
    graph: 'M8 6a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M2 18a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M16 18a3 3 0 1 0 6 0a3 3 0 1 0 -6 0M10 9l-4 6m7-6 5 6M8 18h8',
    bell: 'M4 18h16l-2-4v-4a6 6 0 0 0-12 0v4ZM10 21h4',
    sliders: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0a2 2 0 1 0 -4 0M13 17a2 2 0 1 0 4 0a2 2 0 1 0 -4 0',
    filter: 'M3 4h18l-7 8v6l-4 2v-8Z',
    sound: 'M3 9h4l5-4v14l-5-4H3Zm13-1a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14',
    muted: 'M3 9h4l5-4v14l-5-4H3Zm13 0 6 6m0-6-6 6',
    contact: 'M15 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-4m-2-12a4 4 0 0 1 0 8M12.5 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
    discover: 'M16.5 10a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0M15 15l6 6',
    radar: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0ZM12 3v4m0 10v4M3 12h4m10 0h4',
    channels: 'M12 14v8m3-13a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM7 4a7 7 0 0 0 0 10m10-10a7 7 0 0 1 0 10M4 2a10 10 0 0 0 0 14M20 2a10 10 0 0 1 0 14',
    trending: 'M3 20h18M5 17v-5h3v5m3 0V8h3v9m3 0V4h3v13',
    mail: 'M2.5 5h19v14h-19ZM3 6l9 7 9-7',
    profile: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Zm-6-3a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM5 19c2-5 12-5 14 0',
    add: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20-11h-6m3-3v6M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
    link: 'M10 14l4-4m-6 6-1 1a3 3 0 0 1-4-4l4-4a3 3 0 0 1 4 0m2 6a3 3 0 0 0 4 0l4-4a3 3 0 0 0-4-4l-1 1',
    chat: 'M4 16a8 8 0 0 1-1-4c0-4 4-7 9-7s9 3 9 7-4 7-9 7l-4-1-5 2Z',
    file: 'M6 2h8l5 5v15H6Zm8 0v6h5',
    send: 'm2 10 20-8-8 20-3-9Zm9 3L22 2',
    computer: 'M3 3h18v13H3Zm9 13v5m-5 0h10',
    close: 'm5 5 14 14M19 5 5 19',
};
export function Icon({ name, size = 22 }: { name: keyof typeof strokes; size?: number }) {
    return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={strokes[name]} /></svg>;
}
export function Sprite({ row, frame, size = 24 }: { row: number; frame: number; size?: number }) {
    const dimension = row === 80 ? 25 : 19;
    const ratio = size / dimension;
    return <span aria-hidden="true" className="legacy-sprite" style={{
        width: size, height: size, backgroundSize: `${240 * ratio}px ${140 * ratio}px`,
        backgroundPosition: `-${frame * size}px -${row * ratio}px`,
    }} />;
}
export function StatusDot({ status, size = 16 }: { status: string; size?: number }) {
    const frame = Math.max(0, statuses.findIndex(([key]) => key === status));
    return <Sprite row={0} frame={frame} size={size} />;
}
export function Avatar({ person, size = 40 }: { person: Pick<Person, 'id' | 'avatar_id'>; size?: number }) {
    const { image, size: backgroundSize, position } = avatarSprite(person.avatar_id ?? defaultAvatarId(person.id));
    return <span aria-hidden="true" className="avatar" style={{
        width: size, height: size, backgroundImage: `url(${assetUrl(image)})`, backgroundSize, backgroundPosition: position,
    }} />;
}
export function Select({ aria, value, options, onChange, any }: { aria: string; value: string;
    options: Option[]; onChange: (value: string) => void; any?: string }) {
    return <select aria-label={aria} value={value} onChange={event => onChange(event.currentTarget.value)}>
        {any && <option value="">{any}</option>}
        {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
    </select>;
}
export function Modal({ title, children, close, header, titleIcon, className = '' }: { title: string;
    children: ReactNode; close: () => void; header?: ReactNode; titleIcon?: ReactNode; className?: string }) {
    const ref = useRef<HTMLDialogElement>(null);
    useEffect(() => { ref.current?.showModal(); }, []);
    return <dialog aria-label={title} className={className} ref={ref} onCancel={event => { event.preventDefault(); close(); }}>
        {header}
        <div className="dialog-title"><strong>{titleIcon}{title}</strong>
            <button className="icon-button" aria-label="Close" onClick={close}><Icon name="close" size={18} /></button>
        </div>
        {children}
    </dialog>;
}
// Odigo.exe FUN_004788db overlays RadarStatus frames in presence order 3, 2, 4, 6.
const radarStatusFrames = [3, 2, 4, 6].map(id => presenceStatuses[id - 1].label);
function RadarStatus({ status }: { status: string }) {
    const normalized = normalizePresenceStatus(status);
    const frame = normalized ? radarStatusFrames.indexOf(normalized) : -1;
    if (frame < 0) return null;
    return <span aria-hidden="true" className="radar-status" style={{
        backgroundImage: `url(${assetUrl('odigo-classic/RadarStatus.png')})`,
        backgroundPositionX: `-${frame * 35}px`,
    }} />;
}

const positions = [
    [37, 16], [63, 16],
    [19, 36], [39, 36], [61, 36], [81, 36],
    [19, 59], [39, 59], [61, 59], [81, 59],
    [37, 80], [63, 80],
];
export const radarPageSize = positions.length;
const ring = [[50,12],[84,31],[84,65],[50,84],[16,65],[16,31]];
export function RadarFace({ people, scanning, select, compact }: { compact?: boolean; people: Person[]; scanning: boolean; select: (p: Person) => void }) {
    const beam = useRef<HTMLDivElement>(null);
    const angle = useRef(0);
    useLayoutEffect(() => {
        const element = beam.current;
        if (!element || location.pathname !== '/web/') return;
        const reduced = matchMedia('(prefers-reduced-motion: reduce)');
        let frame = 0;
        const start = performance.now();
        const initial = angle.current;
        const draw = (now: number) => {
            const elapsed = Math.max(0, now - start);
            const turns = elapsed / (scanning ? 1350 : 12000);
            // Reduced motion allows one requested sweep, never continuous rotation.
            angle.current = (initial + (reduced.matches ? Math.min(turns, 1) : turns)) % 1;
            element.style.transform = `rotate(${angle.current}turn)`;
            if (!reduced.matches || turns < 1) frame = requestAnimationFrame(draw);
        };
        const idle = () => {
            cancelAnimationFrame(frame);
            if (compact && !reduced.matches) frame = requestAnimationFrame(draw);
        };
        if (scanning) frame = requestAnimationFrame(draw);
        else if (compact) {
            idle();
            reduced.addEventListener('change', idle);
        }
        return () => {
            cancelAnimationFrame(frame);
            reduced.removeEventListener('change', idle);
        };
    }, [compact, scanning]);
    const points = compact ? ring : positions;
    return <div className={`radar-face ${scanning ? 'scanning' : ''}`}>
        <div className="radar-grid" aria-hidden="true" /><div ref={beam} className="beam" aria-hidden="true" />
        <span className="radar-center" aria-hidden="true">Ø</span>
        {people.map((person, index) => <button type="button" key={person.id}
            aria-label={person.demo ? `${person.name} (demo)` : person.name}
            aria-description={label(person.status)}
            title={`${person.name} · ${label(person.status)}`}
            className="radar-person" style={{ '--x': `${points[index][0]}%`, '--y': `${points[index][1]}%` } as CSSProperties}
            onClick={() => select(person)}>
            <span className="radar-figure"><Sprite row={80} frame={person.gender === 'Ženski' ? 1 : 0} size={35} /></span>
            <span className="radar-portrait"><Avatar person={person} size={35} /></span>
            <RadarStatus status={person.status} />
            <span className="radar-name">
                {compact && <StatusDot status={person.status} size={11}/>}<span>{person.name}</span>
                {person.demo && <small>Demo</small>}
            </span>
        </button>)}
    </div>;
}
export function PersonRow({ person, open, unread = 0 }: { person: Person; open: () => void; unread?: number }) {
    return <button type="button" className="person-row" onClick={open}><Avatar person={person} />
        <span><strong>{person.name}{person.demo && ' · Demo'}</strong>
            <small><StatusDot status={person.status} size={13} />{label(person.status)}</small></span>
        {unread > 0 && <span className="unread-label">{unread} unread</span>}
        <span className="row-arrow" aria-hidden="true">›</span>
    </button>;
}
