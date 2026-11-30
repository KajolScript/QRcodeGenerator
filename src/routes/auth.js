import { hit } from '../lib/rate-limit.js';
import { authConfig, endSession, hasSession, hmac, safeEqual, startSession } from '../lib/session.js';
import { clientIp } from '../lib/visitor.js';

const MAX_ATTEMPTS = 10;
const WINDOW_SECONDS = 15 * 60;

export function registerAuth(app, { db, env }) {
    app.use('/api/*', async (c, next) => {
        c.header('Cache-Control', 'no-store');
        // A JSON content type cannot be sent by a plain cross-site form.
        const changes = c.req.method === 'POST' || c.req.method === 'PATCH';
        if (changes && !c.req.header('content-type')?.startsWith('application/json')) {
            return c.json({ error: 'Send JSON' }, 415);
        }

        const config = authConfig(env);
        if (!config) {
            return c.json({ error: 'Login is not set up. Set ADMIN_PASSWORD (12+ characters) and SESSION_SECRET (32+).' }, 503);
        }
        if (c.req.path !== '/api/login' && !hasSession(c, config)) {
            return c.json({ error: 'Please log in' }, 401);
        }
        c.set('auth', config);
        await next();
    });

    app.post('/api/login', async (c) => {
        const config = c.get('auth');
        const key = hmac(config.secret, `login:${clientIp(c)}`);
        if ((await hit(db, key, WINDOW_SECONDS)) > MAX_ATTEMPTS) {
            return c.json({ error: 'Too many attempts. Try again in 15 minutes.' }, 429);
        }
        const body = await c.req.json().catch(() => null);
        if (typeof body?.password !== 'string' || !safeEqual(body.password, config.password)) {
            return c.json({ error: 'Wrong password' }, 401);
        }
        startSession(c, config);
        return c.json({ ok: true });
    });

    app.post('/api/logout', (c) => {
        endSession(c);
        return c.json({ ok: true });
    });
}
