import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';

const COOKIE = 'session';
const LIFETIME_SECONDS = 7 * 24 * 60 * 60;

export const hmac = (secret, value) => createHmac('sha256', secret).update(value).digest('hex');

// Both inputs are hashed first, so the comparison takes the same time for any length.
export function safeEqual(a, b) {
    return timingSafeEqual(Buffer.from(hmac('compare', a)), Buffer.from(hmac('compare', b)));
}

export const newToken = () => randomBytes(32).toString('base64url');

// Only hashes of tokens are stored, so a copy of the database cannot be used to sign in.
export const hashToken = (token) => createHash('sha256').update(token).digest('hex');

// Lax, not Strict: the browser must send the cookie after returning from Google sign-in.
const COOKIE_OPTIONS = { httpOnly: true, secure: true, sameSite: 'Lax', path: '/' };

export async function startSession(c, db, userId) {
    const token = newToken();
    // Neither depends on the other, so they run together.
    await Promise.all([
        db.query('DELETE FROM sessions WHERE expires_at < now()'),
        db.query(
            'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3::int))',
            [hashToken(token), userId, LIFETIME_SECONDS],
        ),
    ]);
    setCookie(c, COOKIE, token, { ...COOKIE_OPTIONS, maxAge: LIFETIME_SECONDS });
}

export async function endSession(c, db) {
    const token = getCookie(c, COOKIE);
    if (token) await db.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
    deleteCookie(c, COOKIE, { path: '/', secure: true });
}

export async function sessionUser(c, db, env) {
    const token = getCookie(c, COOKIE);
    if (!token) return null;
    const [row] = await db.query(
        `SELECT users.id, users.email, users.name, users.privacy_contact, users.retention_days
         FROM sessions JOIN users ON users.id = sessions.user_id
         WHERE sessions.token_hash = $1 AND sessions.expires_at > now()
           AND users.email_verified AND NOT users.is_disabled`,
        [hashToken(token)],
    );
    return row ? { ...row, id: Number(row.id), isAdmin: isAdminEmail(env, row.email) } : null;
}

// The admin is whoever has verified ownership of this address.
export const isAdminEmail = (env, email) =>
    Boolean(env.ADMIN_EMAIL) && env.ADMIN_EMAIL.trim().toLowerCase() === email;
