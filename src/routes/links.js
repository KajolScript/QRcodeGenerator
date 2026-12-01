import { randomInt } from 'node:crypto';
import { bodyLimit } from 'hono/body-limit';
import { parseDesign, readDesign } from '../lib/design.js';
import { listRevisions, saveRevision } from '../lib/revisions.js';
import { deleteExpiredLeads, ownerPrivacy, privacyConfig } from '../lib/privacy.js';
import { hit } from '../lib/rate-limit.js';
import { FORM_MODES, parseDestination, parseId, parseTimeZone, parseTitle } from '../lib/validate.js';

// No 0/o or 1/l/i, so a slug can be typed from a printout.
const ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';
const newSlug = () => Array.from({ length: 7 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

const COLUMNS = 'id, slug, title, destination_url, form_mode, is_active, disabled_by_admin, created_at, updated_at';
const BAD_TITLE = 'Enter a name of up to 100 characters';
const BAD_URL = 'Enter a full web address starting with http:// or https://';
const BAD_MODE = 'Choose off, optional or required for the visitor form';
const NO_PRIVACY = 'Add your privacy contact and retention days before turning on the visitor form';

// Returns an error message, or null when the chosen form mode is allowed.
const formModeError = (mode, user) => {
    if (!FORM_MODES.includes(mode)) return BAD_MODE;
    return mode !== 'off' && !ownerPrivacy(user) ? NO_PRIVACY : null;
};

// BIGINT and COUNT arrive as strings from some drivers.
const toLink = (row) => ({
    ...row,
    id: Number(row.id),
    ...(row.scan_count !== undefined && { scan_count: Number(row.scan_count) }),
    ...(row.lead_count !== undefined && { lead_count: Number(row.lead_count) }),
});

export function registerLinks(app, { db, env }) {
    const maxLinks = Number(env.MAX_LINKS_PER_USER) || 50;
    const settingsFor = (user) => {
        const privacy = ownerPrivacy(user);
        return {
            name: user.name,
            email: user.email,
            is_admin: user.isAdmin,
            privacy_contact: user.privacy_contact ?? '',
            lead_form_available: Boolean(privacy),
            retention_days: privacy?.days ?? null,
        };
    };

    app.get('/api/settings', (c) => c.json(settingsFor(c.get('user'))));

    app.patch('/api/settings', async (c) => {
        const user = c.get('user');
        const body = (await c.req.json().catch(() => null)) ?? {};
        const privacy = privacyConfig({
            PRIVACY_CONTACT: String(body.privacy_contact ?? ''),
            RETENTION_DAYS: body.retention_days,
        });
        if (!privacy) {
            return c.json({ error: 'Enter a contact (up to 200 characters) and 1 to 3650 days.' }, 400);
        }
        await db.query('UPDATE users SET privacy_contact = $2, retention_days = $3 WHERE id = $1',
            [user.id, privacy.contact, privacy.days]);
        return c.json(settingsFor({ ...user, privacy_contact: privacy.contact, retention_days: privacy.days }));
    });

    app.get('/api/links', async (c) => {
        const user = c.get('user');
        await deleteExpiredLeads(db, user.id, ownerPrivacy(user));
        const rows = await db.query(
            `SELECT ${COLUMNS},
                    (SELECT COUNT(*) FROM scans WHERE scans.link_id = links.id) AS scan_count,
                    (SELECT COUNT(*) FROM leads WHERE leads.link_id = links.id) AS lead_count
             FROM links WHERE user_id = $1 ORDER BY created_at DESC, id DESC`,
            [user.id],
        );
        return c.json({ links: rows.map(toLink) });
    });

    app.post('/api/links', async (c) => {
        const body = await c.req.json().catch(() => null);
        const title = parseTitle(body?.title);
        if (!title) return c.json({ error: BAD_TITLE }, 400);
        const destination = parseDestination(body.destination_url);
        if (!destination) return c.json({ error: BAD_URL }, 400);
        const formMode = body.form_mode ?? 'off';
        const user = c.get('user');
        const modeError = formModeError(formMode, user);
        if (modeError) return c.json({ error: modeError }, 400);
        if (!user.isAdmin) {
            const [{ total }] = await db.query('SELECT COUNT(*) AS total FROM links WHERE user_id = $1', [user.id]);
            if (Number(total) >= maxLinks) {
                return c.json({ error: `You can have up to ${maxLinks} codes. Delete one to make another.` }, 403);
            }
            if ((await hit(db, `create:${user.id}`, 15 * 60)) > 20) {
                return c.json({ error: 'Too many new codes. Try again in 15 minutes.' }, 429);
            }
        }

        for (let attempt = 0; attempt < 5; attempt++) {
            const [row] = await db.query(
                `INSERT INTO links (slug, title, destination_url, form_mode, user_id) VALUES ($1, $2, $3, $4, $5)
                 ON CONFLICT (slug) DO NOTHING RETURNING ${COLUMNS}`,
                [newSlug(), title, destination, formMode, user.id],
            );
            if (row) return c.json({ link: { ...toLink(row), scan_count: 0, lead_count: 0 } }, 201);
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
        if (body.form_mode !== undefined) {
            const modeError = formModeError(body.form_mode, c.get('user'));
            if (modeError) return c.json({ error: modeError }, 400);
        }

        const [row] = await db.query(
            `UPDATE links SET
                 title = COALESCE($2, title),
                 destination_url = COALESCE($3, destination_url),
                 is_active = COALESCE($4::boolean, is_active),
                 form_mode = COALESCE($5, form_mode),
                 updated_at = now()
             WHERE id = $1 AND user_id = $6 RETURNING ${COLUMNS}`,
            [id, title, destination, body.is_active ?? null, body.form_mode ?? null, c.get('user').id],
        );
        return row ? c.json({ link: toLink(row) }) : c.json({ error: 'Link not found' }, 404);
    });

    const limitDesign = bodyLimit({
        maxSize: 200 * 1024,
        onError: (c) => c.json({ error: 'That logo is too large.' }, 413),
    });

    // Designs are kept apart from the link list, because a logo makes them large.
    app.patch('/api/links/:id/design', limitDesign, async (c) => {
        const id = parseId(c.req.param('id'));
        const body = await c.req.json().catch(() => null);
        let saved = null; // null puts the plain black and white code back.
        if (body?.design !== null) {
            const { design, error } = parseDesign(body?.design);
            if (error) return c.json({ error }, 400);
            saved = JSON.stringify(design);
        }
        const rows = id
            ? await db.query(
                'UPDATE links SET design = $3, updated_at = now() WHERE id = $1 AND user_id = $2 RETURNING id',
                [id, c.get('user').id, saved],
            )
            : [];
        if (!rows.length) return c.json({ error: 'Link not found' }, 404);
        // Every saved design is kept, so earlier ones can be downloaded or restored.
        const revision = saved ? await saveRevision(db, id, saved) : null;
        return c.json({ ok: true, revision });
    });

    app.get('/api/links/:id/revisions', async (c) => {
        const id = parseId(c.req.param('id'));
        const [link] = id
            ? await db.query('SELECT id FROM links WHERE id = $1 AND user_id = $2', [id, c.get('user').id])
            : [];
        if (!link) return c.json({ error: 'Link not found' }, 404);
        return c.json(await listRevisions(db, id, parseId(c.req.query('before') ?? '')));
    });

    app.delete('/api/links/:id', async (c) => {
        const id = parseId(c.req.param('id'));
        const rows = id
            ? await db.query('DELETE FROM links WHERE id = $1 AND user_id = $2 RETURNING id', [id, c.get('user').id])
            : [];
        return rows.length ? c.json({ ok: true }) : c.json({ error: 'Link not found' }, 404);
    });

    app.get('/api/links/:id/stats', async (c) => {
        const id = parseId(c.req.param('id'));
        const [link] = id
            ? await db.query(`SELECT ${COLUMNS} FROM links WHERE id = $1 AND user_id = $2`, [id, c.get('user').id])
            : [];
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
        // Column names below are fixed text, never user input.
        const countBy = async (expression) => {
            const rows = await db.query(
                `SELECT ${expression} AS label, COUNT(*) AS scans FROM scans WHERE link_id = $1
                 GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 10`,
                [id],
            );
            return rows.map((row) => ({ label: row.label, scans: Number(row.scans) }));
        };
        const breakdowns = {
            device: await countBy('device_type'),
            os: await countBy('os'),
            browser: await countBy('browser'),
            country: await countBy("COALESCE(country, 'Unknown')"),
            city: await countBy("COALESCE(city, 'Unknown')"),
        };
        const hourRows = await db.query(
            `SELECT EXTRACT(HOUR FROM scanned_at AT TIME ZONE $2::text)::int AS hour, COUNT(*) AS scans
             FROM scans WHERE link_id = $1 GROUP BY 1`,
            [id, timeZone],
        );
        const hourly = Array.from({ length: 24 }, (_, hour) =>
            Number(hourRows.find((row) => Number(row.hour) === hour)?.scans ?? 0));

        const [{ design }] = await db.query('SELECT design FROM links WHERE id = $1', [id]);

        return c.json({
            breakdowns,
            hourly,
            link: { ...toLink(link), design: readDesign(design) },
            total: Number(totals.total),
            unique_visitors: Number(totals.unique_visitors),
            daily: daily.map((row) => ({ day: row.day, scans: Number(row.scans) })),
            recent,
        });
    });
}
