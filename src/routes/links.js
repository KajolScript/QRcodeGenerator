import { randomInt } from 'node:crypto';
import { parseDestination, parseId, parseTimeZone, parseTitle } from '../lib/validate.js';

// No 0/o or 1/l/i, so a slug can be typed from a printout.
const ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';
const newSlug = () => Array.from({ length: 7 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

const COLUMNS = 'id, slug, title, destination_url, is_active, created_at, updated_at';
const BAD_TITLE = 'Enter a name of up to 100 characters';
const BAD_URL = 'Enter a full web address starting with http:// or https://';

// BIGINT and COUNT arrive as strings from some drivers.
const toLink = (row) => ({
    ...row,
    id: Number(row.id),
    ...(row.scan_count !== undefined && { scan_count: Number(row.scan_count) }),
});

export function registerLinks(app, { db }) {
    app.get('/api/links', async (c) => {
        const rows = await db.query(
            `SELECT ${COLUMNS},
                    (SELECT COUNT(*) FROM scans WHERE scans.link_id = links.id) AS scan_count
             FROM links ORDER BY created_at DESC, id DESC`,
        );
        return c.json({ links: rows.map(toLink) });
    });

    app.post('/api/links', async (c) => {
        const body = await c.req.json().catch(() => null);
        const title = parseTitle(body?.title);
        if (!title) return c.json({ error: BAD_TITLE }, 400);
        const destination = parseDestination(body.destination_url);
        if (!destination) return c.json({ error: BAD_URL }, 400);

        for (let attempt = 0; attempt < 5; attempt++) {
            const [row] = await db.query(
                `INSERT INTO links (slug, title, destination_url) VALUES ($1, $2, $3)
                 ON CONFLICT (slug) DO NOTHING RETURNING ${COLUMNS}`,
                [newSlug(), title, destination],
            );
            if (row) return c.json({ link: { ...toLink(row), scan_count: 0 } }, 201);
        }
        throw new Error('Could not create a unique slug');
    });

    app.patch('/api/links/:id', async (c) => {
        const id = parseId(c.req.param('id'));
        if (!id) return c.json({ error: 'Link not found' }, 404);
        const body = (await c.req.json().catch(() => null)) ?? {};

        let title = null;
        if (body.title !== undefined) {
            title = parseTitle(body.title);
            if (!title) return c.json({ error: BAD_TITLE }, 400);
        }
        let destination = null;
        if (body.destination_url !== undefined) {
            destination = parseDestination(body.destination_url);
            if (!destination) return c.json({ error: BAD_URL }, 400);
        }
        if (body.is_active !== undefined && typeof body.is_active !== 'boolean') {
            return c.json({ error: 'is_active must be true or false' }, 400);
        }

        const [row] = await db.query(
            `UPDATE links SET
                 title = COALESCE($2, title),
                 destination_url = COALESCE($3, destination_url),
                 is_active = COALESCE($4::boolean, is_active),
                 updated_at = now()
             WHERE id = $1 RETURNING ${COLUMNS}`,
            [id, title, destination, body.is_active ?? null],
        );
        return row ? c.json({ link: toLink(row) }) : c.json({ error: 'Link not found' }, 404);
    });

    app.delete('/api/links/:id', async (c) => {
        const id = parseId(c.req.param('id'));
        const rows = id ? await db.query('DELETE FROM links WHERE id = $1 RETURNING id', [id]) : [];
        return rows.length ? c.json({ ok: true }) : c.json({ error: 'Link not found' }, 404);
    });

    app.get('/api/links/:id/stats', async (c) => {
        const id = parseId(c.req.param('id'));
        const [link] = id ? await db.query(`SELECT ${COLUMNS} FROM links WHERE id = $1`, [id]) : [];
        if (!link) return c.json({ error: 'Link not found' }, 404);

        // Days are grouped in the viewer's time zone.
        const timeZone = parseTimeZone(c.req.query('tz'));
        const [totals] = await db.query(
            'SELECT COUNT(*) AS total, COUNT(DISTINCT visitor_hash) AS unique_visitors FROM scans WHERE link_id = $1',
            [id],
        );
        const daily = await db.query(
            `WITH days AS (
                 SELECT ((now() AT TIME ZONE $2::text)::date - n) AS day FROM generate_series(0, 29) AS n
             )
             SELECT to_char(days.day, 'YYYY-MM-DD') AS day, COUNT(scans.id) AS scans
             FROM days
             LEFT JOIN scans ON scans.link_id = $1
                  AND scans.scanned_at >= now() - INTERVAL '31 days'
                  AND (scans.scanned_at AT TIME ZONE $2::text)::date = days.day
             GROUP BY days.day ORDER BY days.day`,
            [id, timeZone],
        );
        const recent = await db.query(
            `SELECT scanned_at, device_type, os, browser, country, city
             FROM scans WHERE link_id = $1 ORDER BY scanned_at DESC, id DESC LIMIT 100`,
            [id],
        );
        return c.json({
            link: toLink(link),
            total: Number(totals.total),
            unique_visitors: Number(totals.unique_visitors),
            daily: daily.map((row) => ({ day: row.day, scans: Number(row.scans) })),
            recent,
        });
    });
}
