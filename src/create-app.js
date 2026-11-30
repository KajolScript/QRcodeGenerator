import { Hono } from 'hono';
import { registerAuth } from './routes/auth.js';
import { registerLeads } from './routes/leads.js';
import { registerLinks } from './routes/links.js';
import { registerRedirect } from './routes/redirect.js';
import { registerSafety } from './routes/safety.js';

// fetcher and clerk are replaced in tests so that no request leaves the computer.
export function createApp({ db, env, waitUntil = () => {}, fetcher, clerk, app = new Hono() }) {
    const deps = { db, env, waitUntil, fetcher, clerk };
    // The site opens on sign-in. Old bookmarks to the removed generator page land there too.
    app.get('/', (c) => c.redirect('/login.html'));
    app.get('/index.html', (c) => c.redirect('/login.html'));
    registerRedirect(app, deps);
    registerAuth(app, deps); // Must come before the routes it protects.
    registerLinks(app, deps);
    registerLeads(app, deps);
    registerSafety(app, deps);
    app.onError((error, c) => {
        console.error(error);
        return c.json({ error: 'Something went wrong' }, 500);
    });
    return app;
}
