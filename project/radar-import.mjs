import { readFile } from 'node:fs/promises';
import { isPortablePasswordHash, normalizeEmail } from './radar-auth.mjs';
import { openRadarStore } from './radar-storage.mjs';

const groups = ['accounts', 'profiles', 'messages', 'archives', 'message_reads'];

function unpack(value) {
    const row = Array.isArray(value) && value.length === 1 ? value[0] : value;
    const result = row?.snapshot ?? row;
    const snapshot = typeof result === 'string' ? JSON.parse(result) : result;
    if (snapshot?.version !== 1 || groups.some(group => !Array.isArray(snapshot[group]))) {
        throw new Error('Nepodržan format izvezene baze.');
    }
    if (snapshot.accounts.length !== snapshot.profiles.length ||
        snapshot.accounts.some(account => (account.password_hash !== null && !isPortablePasswordHash(account.password_hash)) ||
            (account.email !== null && (!account.email || normalizeEmail(account.email) !== account.email)))) {
        throw new Error('Izvoz sadrži nepotpune profile ili nepodržane podatke za prijavu.');
    }
    return snapshot;
}

const file = process.argv[2];
if (!file) {
    console.error('Upotreba: node radar-import.mjs /privatna/putanja/izvoz.json');
    process.exitCode = 1;
} else {
    let store;
    try {
        const snapshot = unpack(JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')));
        store = openRadarStore();
        console.log(JSON.stringify(store.importSnapshot(snapshot)));
    } catch (error) {
        console.error(error instanceof SyntaxError || error.code
            ? 'Uvoz nije uspeo. Proveri putanju i strukturu izvoza. Podaci nisu ispisani.'
            : error.message);
        process.exitCode = 1;
    } finally {
        store?.close();
    }
}
