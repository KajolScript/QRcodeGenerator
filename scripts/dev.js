import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { createApp } from '../src/create-app.js';
import { createNeonDb } from '../src/lib/db.js';
import { createLocalDb } from '../src/lib/local-db.js';
import { migrate } from '../src/lib/schema.js';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));

let db;
if (process.env.DATABASE_URL) {
    db = createNeonDb(process.env.DATABASE_URL);
    console.log('Database: Neon (run "npm run migrate" once to create the tables)');
} else {
    await mkdir('.data', { recursive: true });
    db = await createLocalDb('.data/postgres');
    await migrate(db);
    console.log('Database: local (.data/postgres)');
}

// On Vercel the CDN serves public/. Locally this server does it.
const server = new Hono();
server.use('*', serveStatic({ root: './public' }));
server.route('/', createApp({ db, env: process.env }));

const port = Number(process.env.PORT) || 3000;
serve({ fetch: server.fetch, port, hostname: '127.0.0.1' }, () => {
    console.log(`Open http://localhost:${port}`);
    if (!process.env.ADMIN_PASSWORD || !process.env.SESSION_SECRET) {
        console.warn('Login is disabled: copy .env.example to .env and restart.');
    }
});
