import { hashToken, newToken } from '../src/lib/session.js';

// Creates a confirmed account with a session, and returns the cookie for it.
export async function signedInUser(db, email, { privacy = false } = {}) {
    const [user] = await db.query(
        `INSERT INTO users (email, name, email_verified, privacy_contact, retention_days, created_at)
         VALUES ($1, 'Test User', TRUE, $2, $3, now() - interval '30 days') RETURNING id`,
        [email, privacy ? 'privacy@example.test' : null, privacy ? 90 : null],
    );
    const token = newToken();
    await db.query(
        "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '1 day')",
        [hashToken(token), user.id],
    );
    return { id: Number(user.id), cookie: `session=${token}` };
}
