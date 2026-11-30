import pg from 'pg';

export function postgresPool(connectionString, ca) {
    const url = new URL(connectionString);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
        [...url.searchParams].some(([key, value]) =>
            key.startsWith('ssl') && (key !== 'sslmode' || value !== 'verify-full'))) {
        throw new Error('Use a PostgreSQL URL with verified TLS.');
    }
    // pg replaces the configured TLS options when the URL contains sslmode.
    url.searchParams.delete('sslmode');
    return new pg.Pool({
        connectionString: url.toString(),
        ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}) },
        max: 3,
        connectionTimeoutMillis: 5000,
        idleTimeoutMillis: 10000,
    });
}

export function postgresDatabase(pool) {
    return {
        query: (sql, params) => pool.query(sql, params),
        async transaction(work) {
            const client = await pool.connect();
            let discard = false;
            try {
                await client.query('BEGIN');
                const result = await work(client);
                await client.query('COMMIT');
                return result;
            } catch (error) {
                try {
                    await client.query('ROLLBACK');
                } catch {
                    discard = true;
                }
                throw error;
            } finally {
                client.release(discard);
            }
        },
    };
}

export async function first(db, sql, params) {
    return (await db.query(sql, params)).rows[0];
}

export async function lockAccount(db, accountId) {
    // Serialize mutations for an account without giving the runtime role account write access.
    await db.query('SELECT pg_advisory_xact_lock(808, hashtext($1))', [accountId]);
}
