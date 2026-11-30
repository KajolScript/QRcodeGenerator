import { neon } from '@neondatabase/serverless';

// A database is anything with query(text, params) that resolves to an array of rows.

export function createNeonDb(url) {
    const sql = neon(url);
    return { query: (text, params = []) => sql.query(text, params) };
}

// Connects on first use, so a missing setting fails the request with a clear message
// and does not crash while the module loads.
export function lazyNeonDb(env) {
    let db;
    return {
        async query(text, params) {
            if (!db) {
                if (!env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
                db = createNeonDb(env.DATABASE_URL);
            }
            return db.query(text, params);
        },
    };
}
