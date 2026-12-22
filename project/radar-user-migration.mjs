import { randomUUID } from 'node:crypto';

// Historical data for the v6 migration only. These profiles never create sessions.
const legacyProfiles = [
    ['demo-1', 'Lana', 1, 'Spremna za razgovor', 'retro.example', 'Druženje', '25–34', 'Ženski', 'Srbija', 'Srpski', 'Umetnost', 'Upoznavanje', 'Vaga'],
    ['demo-2', 'Milan', 2, 'Sluša muziku', 'retro.example', 'Muzika', '35–49', 'Muški', 'Srbija', 'Srpski', 'Tehnologija', 'Razgovor', 'Lav'],
    ['demo-3', 'Iva', 7, 'Istražuje internet', 'radio.example', 'Internet', '25–34', 'Ženski', 'Mađarska', 'Mađarski', 'Tehnologija', 'Savet', 'Vodolija'],
    ['demo-4', 'Nikola', 6, 'Tu sam', 'retro.example', 'Igre', '18–24', 'Muški', 'Srbija', 'Srpski', 'Učenik / student', 'Igranje', 'Bik'],
];

export function migrateLegacyUsers(db, messageTable, messageIndexes, accountFlag) {
    // Both deterministic markers from the retired seeder must match independently.
    const seedIds = new Map(Array.from({ length: 100 }, (_, index) => {
        const suffix = String(index + 1).padStart(3, '0');
        return ['0d190000-0000-4000-8000-' + suffix.padStart(12, '0'), 'radar-seed-' + suffix + '@example.test'];
    }));
    const candidates = db.prepare(`SELECT id, email FROM accounts
        WHERE id GLOB '0d190000-0000-4000-8000-*' OR email GLOB 'radar-seed-*@example.test'`).all();
    const protectedAccount = db.prepare(`SELECT 1 FROM odigo_admin_roles WHERE account_id = ?
        UNION ALL SELECT 1 FROM odigo_releases WHERE created_by = ?`);
    for (const { id, email } of candidates) {
        if (!seedIds.has(id) || seedIds.get(id) !== email || protectedAccount.get(id, id)) {
            throw new Error('Cannot safely identify legacy seeded accounts; no migration applied.');
        }
    }

    // The storage upgrade holds a write transaction with foreign keys temporarily off.
    // Remove only account-owned data and cross-account references to the retired accounts.
    const remove = [
        ['message_reads', 'owner_id'],
        ['archives', 'owner_id'], ['archives', 'peer_id'],
        ['mobile_contact_group_members', 'owner_id'], ['mobile_contact_group_members', 'peer_id'],
        ['mobile_contact_groups', 'owner_id'],
        ['mobile_contacts', 'owner_id'], ['mobile_contacts', 'peer_id'],
        ['remembered_logins', 'owner_id'], ['sessions', 'owner_id'], ['changes', 'owner_id'],
        ['odigo_release_rollout', 'account_id'],
        ['messages', 'sender_id'], ['messages', 'recipient_id'],
        ['profiles', 'id'], ['accounts', 'id'],
    ].map(([table, key]) => db.prepare(`DELETE FROM ${table} WHERE ${key} = ?`));
    for (const { id } of candidates) {
        for (const statement of remove) statement.run(id);
    }

    db.exec(`ALTER TABLE accounts ADD COLUMN ${accountFlag('is_demo')};
        ALTER TABLE accounts ADD COLUMN ${accountFlag('ai_enabled')};
        ${messageTable}`);
    const createAccount = db.prepare('INSERT INTO accounts (id, created_at, is_demo) VALUES (?, ?, 1)');
    const createProfile = db.prepare(`INSERT INTO profiles
        (id,name,avatar_id,mood,site,topic,age,gender,region,language,occupation,intention,zodiac)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const moveConversation = db.prepare(`INSERT INTO messages_next (id,sender_id,recipient_id,body,created_at,client_request_id)
        SELECT id,sender_id,?,body,created_at,client_request_id FROM messages WHERE demo_peer = ? AND demo_reply = 0`);
    const moveArchive = db.prepare('UPDATE archives SET peer_id = ? WHERE peer_id = ?');
    for (const [legacyId, ...fields] of legacyProfiles) {
        const id = randomUUID();
        createAccount.run(id, Date.now());
        createProfile.run(id, ...fields);
        moveConversation.run(id, legacyId);
        moveArchive.run(id, legacyId);
    }

    const { seq = 0 } = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'messages'").get() ?? {};
    db.exec(`
        INSERT INTO messages_next (id,sender_id,recipient_id,body,created_at,client_request_id)
            SELECT id,sender_id,recipient_id,body,created_at,client_request_id FROM messages WHERE demo_peer IS NULL;
        DELETE FROM message_reads WHERE message_id NOT IN (SELECT id FROM messages_next);
        DROP TABLE messages;
        ALTER TABLE messages_next RENAME TO messages;
        ${messageIndexes}
        UPDATE odigo_settings SET values_json = json_remove(values_json, '$.demoProfiles', '$.demoMessaging')
            WHERE json_type(values_json, '$.demoProfiles') IS NOT NULL OR json_type(values_json, '$.demoMessaging') IS NOT NULL;
        INSERT INTO changes (owner_id, revision) SELECT id, 1 FROM profiles WHERE 1
            ON CONFLICT(owner_id) DO UPDATE SET revision = revision + 1;
    `);
    // Keep cursors monotonic even if the latest messages were removed.
    db.prepare("INSERT INTO sqlite_sequence (name, seq) SELECT 'messages', ? WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'messages')").run(seq);
    db.prepare("UPDATE sqlite_sequence SET seq = max(seq, ?) WHERE name = 'messages'").run(seq);
    if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('User migration failed referential integrity checks.');
    return { removed: candidates.length, remaining: db.prepare('SELECT count(*) AS count FROM accounts').get().count };
}
