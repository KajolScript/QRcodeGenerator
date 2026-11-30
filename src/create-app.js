import { Hono } from 'hono';
import { registerAuth } from './routes/auth.js';
import { registerLeads } from './routes/leads.js';
import { registerLinks } from './routes/links.js';
import { registerRedirect } from './routes/redirect.js';

export function createApp({ db, env, waitUntil = () => {}, app = new Hono() }) {
    const deps = { db, env, waitUntil };
    app.get('/', (c) => c.redirect('/index.html'));
    registerRedirect(app, deps);
    registerAuth(app, deps); // Must come before the routes it protects.
    registerLinks(app, deps);
    registerLeads(app, deps);
    app.onError((error, c) => {
        console.error(error);
        return c.json({ error: 'Something went wrong' }, 500);
    });
    return app;
}
