import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createClerk } from '../lib/clerk.js';
import { authorizationUrl, exchangeCode, googleConfig } from '../lib/google.js';
import { createMailer } from '../lib/mailer.js';
import { hashPassword, isAcceptablePassword, verifyPassword } from '../lib/password.js';
import { hit } from '../lib/rate-limit.js';
import {
    endSession, hashToken, hmac, isAdminEmail, newToken, safeEqual, sessionUser, startSession,
} from '../lib/session.js';
import { parseEmail, parseTitle } from '../lib/validate.js';
import { clientIp } from '../lib/visitor.js';

const WINDOW_SECONDS = 15 * 60;
const LINK_MINUTES = 60;
const OAUTH_COOKIE = 'oauth';
const PUBLIC = (path) => path.startsWith('/api/auth/') || path === '/api/report';
const CHECK_EMAIL = { ok: true, message: 'If that address can be used, we have sent it a link. Check your email.' };

export function registerAuth(app, { db, env, fetcher, clerk = createClerk(env) }) {
    const configured = () => (env.SESSION_SECRET?.length ?? 0) >= 32;
    // New accounts are opened only when the owner says so. The admin can always join.
    const maySignUp = (email) => env.SIGNUP_ENABLED === 'true' || isAdminEmail(env, email);

    // True while the caller is within the limit. Keys are hashed, so no address is stored.
    const allow = async (name, value, max) =>
        (await hit(db, hmac(env.SESSION_SECRET, `${name}:${value}`), WINDOW_SECONDS)) <= max;
    const tooMany = (c) => c.json({ error: 'Too many attempts. Try again in 15 minutes.' }, 429);

    // Links made before accounts existed go to the admin.
    const claimUnownedLinks = async (userId, email) => {
        if (isAdminEmail(env, email)) await db.query('UPDATE links SET user_id = $1 WHERE user_id IS NULL', [userId]);
    };

    app.use('/api/*', async (c, next) => {
        c.header('Cache-Control', 'no-store');
        // A JSON content type cannot be sent by a plain cross-site form.
        const changes = c.req.method === 'POST' || c.req.method === 'PATCH';
        if (changes && !c.req.header('content-type')?.startsWith('application/json')) {
            return c.json({ error: 'Send JSON' }, 415);
        }
        if (!configured()) return c.json({ error: 'Login is not set up. Set SESSION_SECRET (32+ characters).' }, 503);
        if (!PUBLIC(c.req.path)) {
            const user = await sessionUser(c, db, env);
            if (!user) return c.json({ error: 'Please log in' }, 401);
            c.set('user', user);
        }
        await next();
    });

    // When Clerk is set up it is the only way in, and the other sign-in routes are off.
    const CLERK_ROUTES = ['/api/auth/options', '/api/auth/clerk', '/api/auth/logout'];
    app.use('/api/auth/*', async (c, next) => {
        if (clerk && !CLERK_ROUTES.includes(c.req.path)) return c.json({ error: 'Not found' }, 404);
        await next();
    });

    app.get('/api/auth/options', (c) => c.json(clerk
        ? { clerk: { publishableKey: clerk.publishableKey, host: clerk.host }, google: false, email: false }
        : {
            google: Boolean(googleConfig(env)),
            email: Boolean(createMailer(env) && env.APP_URL),
            signup: env.SIGNUP_ENABLED === 'true',
        }));

    // Finds or creates the local account for a Clerk user with a verified email.
    async function resolveClerkUser(clerkId, profile) {
        const columns = 'id, email, email_verified, is_disabled, clerk_id';
        const [existing] = await db.query(`SELECT ${columns} FROM users WHERE email = $1`, [profile.email]);
        if (existing) {
            if (existing.is_disabled) return { error: 'This account is disabled.' };
            // The address already belongs to a different Clerk user.
            if (existing.clerk_id) return { error: 'This email is linked to another sign-in. Contact the owner.' };
            // An unconfirmed account may have been started by someone else: drop its password.
            await db.query(
                `UPDATE users SET clerk_id = $2, email_verified = TRUE,
                     password_hash = CASE WHEN email_verified THEN password_hash ELSE NULL END
                 WHERE id = $1`,
                [existing.id, clerkId],
            );
            return { user: existing };
        }
        if (!maySignUp(profile.email)) return { error: 'New accounts are not open yet.' };
        const [created] = await db.query(
            'INSERT INTO users (email, name, clerk_id, email_verified) VALUES ($1, $2, $3, TRUE) RETURNING id, email',
            [profile.email, profile.name, clerkId],
        );
        return { user: created };
    }

    // Exchanges a Clerk session token for this app's own session cookie.
    app.post('/api/auth/clerk', async (c) => {
        if (!clerk) return c.json({ error: 'Not found' }, 404);
        if (!(await allow('clerk-ip', clientIp(c), 30))) return tooMany(c);
        // Only a token sent by our own page counts, not one in a cookie.
        if (!c.req.header('authorization')?.startsWith('Bearer ')) return c.json({ error: 'Please sign in' }, 401);
        const clerkId = await clerk.verify(c.req.raw).catch((error) => {
            console.error('Clerk sign-in failed:', error.message);
            return null;
        });
        if (!clerkId) return c.json({ error: 'Your sign-in could not be confirmed. Please try again.' }, 401);
        // A returning user was checked when first linked, so Clerk is not asked again.
        const [known] = await db.query('SELECT id, email, is_disabled FROM users WHERE clerk_id = $1', [clerkId]);
        let result;
        if (known) {
            result = known.is_disabled ? { error: 'This account is disabled.' } : { user: known };
        } else {
            const profile = await clerk.profile(clerkId);
            if (!profile) return c.json({ error: 'Verify your email address first.' }, 403);
            result = await resolveClerkUser(clerkId, profile);
        }
        const { user, error } = result;
        if (error) return c.json({ error }, 403);
        await claimUnownedLinks(Number(user.id), user.email);
        await startSession(c, db, user.id);
        return c.json({ ok: true });
    });

    app.post('/api/auth/login', async (c) => {
        const body = await c.req.json().catch(() => null);
        const email = parseEmail(body?.email);
        if (!(await allow('login-ip', clientIp(c), 20))) return tooMany(c);
        if (email && !(await allow('login-email', email, 10))) return tooMany(c);

        const [user] = email
            ? await db.query('SELECT id, password_hash, email_verified, is_disabled FROM users WHERE email = $1', [email])
            : [];
        const password = typeof body?.password === 'string' ? body.password.slice(0, 200) : '';
        const correct = await verifyPassword(password, user?.password_hash);
        if (!correct || !user.email_verified || user.is_disabled) {
            return c.json({ error: 'Wrong email or password' }, 401);
        }
        await claimUnownedLinks(Number(user.id), email);
        await startSession(c, db, user.id);
        return c.json({ ok: true });
    });

    async function sendLink(userId, email, purpose) {
        const token = newToken();
        await db.query('DELETE FROM email_tokens WHERE user_id = $1 OR expires_at < now()', [userId]);
        await db.query(
            `INSERT INTO email_tokens (token_hash, user_id, purpose, expires_at)
             VALUES ($1, $2, $3, now() + make_interval(mins => $4::int))`,
            [hashToken(token), userId, purpose, LINK_MINUTES],
        );
        // The token is after "#", so it is not sent to the server or written to its logs.
        const url = new URL(`/set-password.html#${token}`, env.APP_URL).href;
        await createMailer(env)({
            to: email,
            subject: purpose === 'verify' ? 'Confirm your email' : 'Reset your password',
            text: `Open this link within ${LINK_MINUTES} minutes to choose your password:\n\n${url}\n\n`
                + 'If you did not ask for this, ignore this email.',
        });
    }

    // Sign-up and "forgot password" answer the same way whether or not an account exists.
    async function emailRequest(c, handle) {
        if (!createMailer(env) || !env.APP_URL) return c.json({ error: 'Email sign-in is not set up yet.' }, 503);
        const body = await c.req.json().catch(() => null);
        const email = parseEmail(body?.email);
        if (!email) return c.json({ error: 'Enter a valid email address.' }, 400);
        if (!(await allow('mail-ip', clientIp(c), 10)) || !(await allow('mail-to', email, 3))) return tooMany(c);
        return handle(email, body);
    }

    app.post('/api/auth/signup', (c) => emailRequest(c, async (email, body) => {
        const name = parseTitle(body.name);
        if (!name) return c.json({ error: 'Enter your name (up to 100 characters).' }, 400);
        if (!maySignUp(email)) return c.json({ error: 'New accounts are not open yet.' }, 403);

        const [created] = await db.query(
            'INSERT INTO users (email, name) VALUES ($1, $2) ON CONFLICT (email) DO NOTHING RETURNING id',
            [email, name],
        );
        const [user] = created ? [{ ...created, email_verified: false }]
            : await db.query('SELECT id, email_verified, is_disabled FROM users WHERE email = $1', [email]);
        if (!user.is_disabled) await sendLink(user.id, email, user.email_verified ? 'reset' : 'verify');
        return c.json(CHECK_EMAIL);
    }));

    app.post('/api/auth/forgot', (c) => emailRequest(c, async (email) => {
        const [user] = await db.query('SELECT id FROM users WHERE email = $1 AND NOT is_disabled', [email]);
        if (user) await sendLink(user.id, email, 'reset');
        return c.json(CHECK_EMAIL);
    }));

    app.post('/api/auth/set-password', async (c) => {
        if (!(await allow('set-password-ip', clientIp(c), 20))) return tooMany(c);
        const body = await c.req.json().catch(() => null);
        if (!isAcceptablePassword(body?.password)) {
            return c.json({ error: 'Use a password of 12 to 200 characters.' }, 400);
        }
        // Deleting while reading means each link works once.
        const [token] = await db.query(
            'DELETE FROM email_tokens WHERE token_hash = $1 AND expires_at > now() RETURNING user_id',
            [hashToken(String(body.token ?? ''))],
        );
        if (!token) return c.json({ error: 'This link has expired or was already used. Ask for a new one.' }, 400);
        const [user] = await db.query(
            `UPDATE users SET password_hash = $2, email_verified = TRUE
             WHERE id = $1 AND NOT is_disabled RETURNING id, email`,
            [token.user_id, await hashPassword(body.password)],
        );
        if (!user) return c.json({ error: 'This account is not available.' }, 403);
        // A new password signs out every other session.
        await db.query('DELETE FROM sessions WHERE user_id = $1', [user.id]);
        await claimUnownedLinks(Number(user.id), user.email);
        await startSession(c, db, user.id);
        return c.json({ ok: true });
    });

    app.post('/api/auth/logout', async (c) => {
        await endSession(c, db);
        return c.json({ ok: true });
    });

    // Not under /api/auth/, so a session is required. Typing the email prevents accidents.
    app.post('/api/account/delete', async (c) => {
        const user = c.get('user');
        if (user.isAdmin) return c.json({ error: 'The admin account cannot be deleted here.' }, 403);
        const body = await c.req.json().catch(() => null);
        if (parseEmail(body?.email) !== user.email) {
            return c.json({ error: 'Type your account email exactly to confirm.' }, 400);
        }
        // Remove the Clerk sign-in first: if that fails, nothing is deleted and they can retry.
        const [{ clerk_id: clerkId }] = await db.query('SELECT clerk_id FROM users WHERE id = $1', [user.id]);
        if (clerkId) {
            if (!clerk) return c.json({ error: 'Account deletion is unavailable right now.' }, 503);
            await clerk.deleteUser(clerkId);
        }
        // The database also removes this user's codes, scans, leads, reports, sessions and tokens.
        await db.query('DELETE FROM users WHERE id = $1', [user.id]);
        await endSession(c, db);
        return c.json({ ok: true });
    });

    app.get('/api/auth/google', (c) => {
        const config = googleConfig(env);
        if (!config) return c.redirect('/login.html?error=unavailable');
        const flow = { state: newToken(), nonce: newToken(), verifier: newToken() };
        const value = `${flow.state}.${flow.nonce}.${flow.verifier}`;
        setCookie(c, OAUTH_COOKIE, value, {
            httpOnly: true, secure: true, sameSite: 'Lax', path: '/api/auth/google', maxAge: 600,
        });
        return c.redirect(authorizationUrl(config, flow));
    });

    // Returns the signed-in user's id, or an error code for the login page.
    async function resolveGoogleUser(profile) {
        const columns = 'id, email, email_verified, is_disabled, google_sub';
        const [known] = await db.query(`SELECT ${columns} FROM users WHERE google_sub = $1`, [profile.sub]);
        if (known) return known.is_disabled ? { error: 'disabled' } : { user: known };

        const [existing] = await db.query(`SELECT ${columns} FROM users WHERE email = $1`, [profile.email]);
        if (existing) {
            if (existing.is_disabled) return { error: 'disabled' };
            if (!profile.authoritative || existing.google_sub) return { error: 'use-password' };
            // An unconfirmed account may have been started by someone else: drop its password.
            await db.query(
                `UPDATE users SET google_sub = $2, email_verified = TRUE,
                     password_hash = CASE WHEN email_verified THEN password_hash ELSE NULL END
                 WHERE id = $1`,
                [existing.id, profile.sub],
            );
            return { user: existing };
        }
        if (!maySignUp(profile.email)) return { error: 'closed' };
        const [created] = await db.query(
            'INSERT INTO users (email, name, google_sub, email_verified) VALUES ($1, $2, $3, TRUE) RETURNING id, email',
            [profile.email, profile.name, profile.sub],
        );
        return { user: created };
    }

    app.get('/api/auth/google/callback', async (c) => {
        const config = googleConfig(env);
        const [state, nonce, verifier] = (getCookie(c, OAUTH_COOKIE) ?? '').split('.');
        deleteCookie(c, OAUTH_COOKIE, { path: '/api/auth/google', secure: true });
        const code = c.req.query('code');
        // The state must match the cookie set in this browser, so nobody else can start the sign-in.
        if (!config || !code || !verifier || !safeEqual(c.req.query('state') ?? '', state)) {
            return c.redirect('/login.html?error=google');
        }
        if (!(await allow('google-ip', clientIp(c), 30))) return c.redirect('/login.html?error=limit');

        let profile;
        try {
            profile = await exchangeCode(config, { code, verifier, nonce }, fetcher);
        } catch (error) {
            console.error('Google sign-in failed:', error.message);
            return c.redirect('/login.html?error=google');
        }
        const { user, error } = await resolveGoogleUser(profile);
        if (error) return c.redirect(`/login.html?error=${error}`);
        await claimUnownedLinks(Number(user.id), user.email);
        await startSession(c, db, user.id);
        return c.redirect('/dashboard.html');
    });
}
