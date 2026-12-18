import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { hashPassword } from './radar-auth.mjs';
import { hasGalleryAvatar } from './radar-avatars.mjs';
import { filters, finderVisibility, offlineStatus, topics } from './radar-filters.mjs';
import { openRadarStore } from './radar-storage.mjs';

const [database, ...extra] = process.argv.slice(2);
if (!database || extra.length) {
    console.error('Usage: node seed-users.mjs <path-to-local-test.sqlite>');
    process.exit(1);
}

const names = ['Ana', 'Mina', 'Sara', 'Lea', 'Nina', 'Luka', 'Marko', 'Vuk', 'Ivan', 'Filip'];
const aliases = ['Atlas', 'Pixel', 'Vinyl', 'Nova', 'Orbit', 'Lotus', 'Echo', 'Comet', 'Indigo', 'Quartz'];
const statusOptions = filters.status[2];
const store = openRadarStore(resolve(database));
try {
    const active = new Set(store.activePeople().map(person => person.id));
    let created = 0;
    for (const [group, alias] of aliases.entries()) {
        for (const [index, name] of names.entries()) {
            const number = group * names.length + index + 1;
            const suffix = String(number).padStart(3, '0');
            const email = `radar-seed-${suffix}@example.test`;
            const id = `0d190000-0000-4000-8000-${suffix.padStart(12, '0')}`;
            const gender = filters.gender[2][index < 5 ? 0 : 1];
            let account = store.account(email);
            if (!account) {
                const passwordHash = await hashPassword(randomBytes(32).toString('hex'));
                if (store.register({ id, email, name: `${name} ${alias}`, gender, passwordHash })) created++;
                account = store.account(email);
            }
            if (account?.id !== id) throw new Error(`Cannot seed ${email}: conflicting or disabled account.`);

            const avatarId = number;
            if (!hasGalleryAvatar(avatarId)) throw new Error(`Missing avatar ${avatarId}.`);
            const status = statusOptions[(index + group) % statusOptions.length];
            store.updateProfile(id, {
                avatar_id: avatarId,
                topic: topics[(index + group) % topics.length],
                age: filters.age[2][(index + 2 * group) % filters.age[2].length],
                region: filters.region[2][(index + group) % filters.region[2].length],
                language: filters.language[2][(index + 2 * group) % filters.language[2].length],
                mood: filters.mood[2][(index + group) % filters.mood[2].length],
                intention: filters.intention[2][(index + 3 * group) % filters.intention[2].length],
                status,
                visibility: finderVisibility.visible,
            });
            if (status !== offlineStatus && !active.has(id)) store.createSession(id);
        }
    }
    console.log(`Seeded 100 radar profiles (${created} new).`);
} finally {
    store.close();
}
