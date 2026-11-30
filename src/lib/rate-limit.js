// Counts hits in fixed time windows. Stored in the database because function memory
// is not shared between instances.
export async function hit(db, key, windowSeconds) {
    const windowStart = Math.floor(Date.now() / 1000 / windowSeconds);
    const [row] = await db.query(
        `INSERT INTO rate_limits (key, window_start, hits) VALUES ($1, $2, 1)
         ON CONFLICT (key) DO UPDATE SET
             hits = CASE WHEN rate_limits.window_start = EXCLUDED.window_start
                         THEN rate_limits.hits + 1 ELSE 1 END,
             window_start = EXCLUDED.window_start
         RETURNING hits`,
        [key, windowStart],
    );
    return Number(row.hits);
}
