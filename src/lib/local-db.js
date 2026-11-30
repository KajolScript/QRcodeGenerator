// Embedded Postgres for development and tests. Not used on Vercel.
import { PGlite } from '@electric-sql/pglite';

export async function createLocalDb(dataDir) {
    const pg = new PGlite(dataDir);
    await pg.waitReady;
    return {
        query: async (text, params = []) => (await pg.query(text, params)).rows,
        close: () => pg.close(),
    };
}
