// Vercel entry point: it looks for a file that imports hono and default-exports the app.
import { waitUntil } from '@vercel/functions';
import { Hono } from 'hono';
import { createApp } from './create-app.js';
import { lazyNeonDb } from './lib/db.js';

const app = createApp({ app: new Hono(), db: lazyNeonDb(process.env), env: process.env, waitUntil });

export default app;
