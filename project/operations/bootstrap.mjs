import { normalizeEmail } from '../radar-auth.mjs';
import { openRadarStore } from '../radar-storage.mjs';

const email = normalizeEmail(process.argv[2]);
if (!process.env.RADAR_DB_PATH || !email) {
    console.error('Set RADAR_DB_PATH to the server database and supply the email of an active Odigo account.');
    process.exitCode = 1;
} else {
    const store = openRadarStore();
    try {
        const account = store.operations.bootstrap(email);
        console.log(account ? 'Initial administrator assigned. Sign in again to open the admin panel.'
            : 'No change. The account must exist and be active, and the database must have no administrator.');
        if (!account) process.exitCode = 1;
    } finally {
        store.close();
    }
}
