import { readdir, readFile } from 'node:fs/promises';

const MIGRATIONS = new URL('../../migrations/', import.meta.url);

// Runs every migration in name order. Migrations must be safe to run more than once,
// and their statements must not contain semicolons inside strings or function bodies.
export async function migrate(db) {
    const files = (await readdir(MIGRATIONS)).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
        const sql = await readFile(new URL(file, MIGRATIONS), 'utf8');
        for (const statement of sql.split(';').map((s) => s.trim()).filter(Boolean)) {
            await db.query(statement);
        }
    }
    return files;
}
