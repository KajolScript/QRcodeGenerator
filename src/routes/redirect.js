import { hmac } from '../lib/session.js';
import { SLUG } from '../lib/validate.js';
import { clientIp, describeDevice, isBot, location } from '../lib/visitor.js';

const unavailablePage = `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Link unavailable</title></head>
<body style="font-family:sans-serif;text-align:center;padding:48px 16px">
<h1>Link unavailable</h1><p>This QR code is not active.</p>
</body></html>`;

export function registerRedirect(app, { db, env, waitUntil }) {
    app.get('/r/:slug', async (c) => {
        c.header('Cache-Control', 'no-store');
        const slug = c.req.param('slug').toLowerCase();
        const [link] = SLUG.test(slug)
            ? await db.query('SELECT id, destination_url FROM links WHERE slug = $1 AND is_active', [slug])
            : [];
        if (!link) return c.html(unavailablePage, 404);

        const ua = c.req.header('user-agent') ?? '';
        // Hono answers HEAD with the GET handler. Neither HEAD nor bots count as scans.
        if (c.req.raw.method === 'GET' && !isBot(ua)) {
            waitUntil(saveScan(c, link.id, ua).catch((error) => console.error('Scan not saved:', error)));
        }
        return c.redirect(link.destination_url, 302);
    });

    async function saveScan(c, linkId, ua) {
        // Without the secret a visitor hash could be reversed by guessing, so none is stored.
        const secret = env.SESSION_SECRET;
        if (!secret) throw new Error('SESSION_SECRET is not set');
        const { deviceType, os, browser } = describeDevice(ua);
        const { country, city } = location(c);
        const visitorHash = hmac(secret, `visitor:${linkId}:${clientIp(c)}:${ua}`);
        await db.query(
            `INSERT INTO scans (link_id, device_type, os, browser, country, city, visitor_hash)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [linkId, deviceType, os, browser, country, city, visitorHash],
        );
    }
}
