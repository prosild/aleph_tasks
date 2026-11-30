import { appConfig } from '../server/config.mjs';
import { postgresDatabase, postgresPool } from '../server/database.mjs';
import { createHandler, internalFailure } from '../server/http.mjs';

let handle;

export default function api(req, res) {
    try {
        if (!handle) {
            const config = appConfig(process.env.T08_ORIGIN, process.env.T08_RP_ID);
            const pool = postgresPool(process.env.T08_DATABASE_URL, process.env.T08_DATABASE_CA);
            pool.on('error', () => console.error('T08 database connection error'));
            handle = createHandler(postgresDatabase(pool), config);
        }
        return handle(req, res);
    } catch {
        internalFailure(res);
    }
}
