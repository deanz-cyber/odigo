import { Capacitor } from '@capacitor/core';
import { filters, presenceStatuses, topics } from '../../radar-filters.mjs';
import { mobileIntentions, mobileMoods } from '../../radar-mobile-options.mjs';

export { filters, topics };
export const isNative = Capacitor.isNativePlatform();
const nativeApiOrigin = isNative ? import.meta.env.VITE_API_ORIGIN : '';
export function backendUrl(path: string) {
    return nativeApiOrigin ? new URL(path, nativeApiOrigin).toString() : path;
}
export function assetUrl(path: string) {
    return '/' + path.replace(/^\/+/, '');
}

export type Person = {
    id: string; name: string; avatar_id: number | null; status: string;
    site?: string; topic?: string; mood?: string; gender?: string; account_type?: 'human' | 'bot';
};
export type ContactGroup = { id: string; name: string; members: string[] };
export type Account = Person & { token: string; visibility: number; intention: string };
export type Message = { id: number; from: string; fromName: string; fromAvatar: number | null;
    to: string; toName: string; toAvatar: number | null; text: string; at: string };
export type History = { messages: Message[]; historyBefore: number | null };
export type Snapshot = History & {
    people: Person[]; archived: string[];
    unread: { peer: string; name: string; count: number; latestId: number }[];
};
export type Payload = Record<string, unknown>;
export type Request = <T>(endpoint: string, data?: Payload, signal?: AbortSignal) => Promise<T>;
export type Option = readonly [string, string];

const englishPresence = [
    'Online', 'Do Not Disturb', 'Be Right Back', 'Away', 'Offline', 'In a Meeting',
];
export const statuses: Option[] = presenceStatuses.map(({ label, id }) => [label, englishPresence[id - 1]]);
export const visibilities: Option[] = [['1', 'Visible'], ['2', 'Hidden']];
export const moods: Option[] = mobileMoods.map(([key, text]) => [key, text]);
export const intentions: Option[] = mobileIntentions.map(([key, text]) => [key, text]);
export const communities: Option[] = [
    ['retro.example', 'Retro community (simulated)'], ['radio.example', 'Radio community (simulated)'],
];

const words: Record<string, string> = {
    Zauzet: 'Do Not Disturb',
    Muzika: 'Music', Internet: 'Internet', Igre: 'Games', 'Druženje': 'Social',
    Ženski: 'Female', Muški: 'Male', Drugo: 'Other', Srbija: 'Serbia', Mađarska: 'Hungary', Ostalo: 'Other',
    Srpski: 'Serbian', Engleski: 'English', Mađarski: 'Hungarian',
    'Učenik / student': 'Student', Tehnologija: 'Technology', Umetnost: 'Arts',
    'Spremna za razgovor': 'Ready to chat', 'Sluša muziku': 'Listening to music', 'Istražuje internet': 'Browsing the web',
    'Slobodan/a': 'Single', 'Slobodan/a, ali zauzet/a': 'Single, in a relationship',
    'Samohrani roditelj': 'Single parent', 'U braku': 'Married', 'U braku sa decom': 'Married with children',
    'Razveden/a': 'Divorced', 'Razveden/a, ali zauzet/a': 'Divorced, in a relationship',
    'U braku, ali tražim': 'Married, looking', 'Udovac/udovica': 'Widowed',
    'Udovac/udovica sa decom': 'Widowed with children',
    Ovan: 'Aries', Bik: 'Taurus', Blizanci: 'Gemini', Rak: 'Cancer', Lav: 'Leo', Devica: 'Virgo',
    Vaga: 'Libra', Škorpija: 'Scorpio', Strelac: 'Sagittarius', Jarac: 'Capricorn',
    Vodolija: 'Aquarius', Ribe: 'Pisces',
};
const englishLabels = new Map<string, string>([
    ...Object.entries(words), ...statuses, ...moods, ...intentions, ...communities,
    ...(filters.age[2] as string[]).map(age => [age, age] as const),
]);

export function label(value = '') {
    return value ? (englishLabels.get(value.normalize('NFC').trim()) ?? 'Not specified') : '';
}

export const filterLabels: Record<keyof typeof filters, string> = {
    age: 'Age range', gender: 'Gender', region: 'Region', language: 'Language', occupation: 'Occupation',
    status: 'Status', relationship: 'Relationship', mood: 'Mood', intention: 'Intention',
    zodiac: 'Zodiac', site: 'Community',
};
export function filterOptions(key: keyof typeof filters): Option[] {
    if (key === 'site') return communities;
    const raw = [...filters[key][2], ...(key === 'mood' ? moods.map(([value]) => value)
        : key === 'intention' ? intentions.map(([value]) => value) : [])];
    return [...new Set(raw)].map(value => [value, label(value)]);
}

const tokenKey = 'odigo-mobile-session';
export const rememberedSession = () => localStorage.getItem(tokenKey);
export const savedSession = () => rememberedSession() ?? sessionStorage.getItem(tokenKey);
export function saveSession(token?: string, remember = false) {
    if (!token) {
        localStorage.removeItem(tokenKey);
        sessionStorage.removeItem(tokenKey);
        return;
    }
    const storage = remember ? localStorage : sessionStorage;
    const otherStorage = remember ? sessionStorage : localStorage;
    storage.setItem(tokenKey, token);
    otherStorage.removeItem(tokenKey);
}
export class ApiError extends Error {
    constructor(public status: number, message: string) { super(message); }
}
export async function request<T>(endpoint: string, data: Payload = {}, token?: string, signal?: AbortSignal): Promise<T> {
    if (endpoint === 'updates') return fetchResponse<T>(endpoint, data, token, signal);
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, 15000);
    try {
        return await fetchResponse<T>(endpoint, data, token, controller.signal);
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
    }
}
async function fetchResponse<T>(endpoint: string, data: Payload, token?: string, signal?: AbortSignal): Promise<T> {
    const response = await fetch(backendUrl('/api/' + endpoint), {
        method: endpoint === 'version' ? 'GET' : 'POST', headers: {
            'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}),
        }, body: endpoint === 'version' ? undefined : JSON.stringify(data), signal,
    });
    if (!response.ok) {
        const message = response.status === 429 ? 'Too many attempts. Try again in a few minutes.'
            : response.status === 401 ? 'Your sign-in is no longer valid.'
            : response.status === 409 && endpoint === 'register' ? 'An account with this email already exists.'
            : response.status === 409 && endpoint === 'mobile/groups' ? 'A group with this name already exists.'
            : response.status === 404 && endpoint === 'mobile/groups' ? 'This group or contact is no longer available.'
            : response.status === 400 ? 'Check the information and try again.'
            : 'The server could not complete the request. Try again.';
        throw new ApiError(response.status, message);
    }
    return response.json() as Promise<T>;
}
export function errorText(error: unknown) {
    return error instanceof ApiError ? error.message : 'Connection lost. Check your connection and try again.';
}
