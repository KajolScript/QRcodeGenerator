import { hit } from '../lib/rate-limit.js';
import { hmac, isAdminEmail } from '../lib/session.js';
import { parseId, SLUG } from '../lib/validate.js';
import { clientIp } from '../lib/visitor.js';

export function registerSafety(app, { db, env }) {
    // Open to anyone: visitors report codes without an account.
    app.post('/api/report', async (c) => {
        const key = hmac(env.SESSION_SECRET, `report:${clientIp(c)}`);
        if ((await hit(db, key, 15 * 60)) > 5) {
            return c.json({ error: 'Too many reports. Try again in 15 minutes.' }, 429);
        }
        const body = await c.req.json().catch(() => null);
        const slug = String(body?.code ?? '').trim().toLowerCase();
        const reason = String(body?.reason ?? '').trim().slice(0, 500);
        if (!SLUG.test(slug) || reason.length < 5) {
            return c.json({ error: 'Describe the problem in at least 5 characters.' }, 400);
        }
        await db.query('INSERT INTO reports (link_id, reason) SELECT id, $2 FROM links WHERE slug = $1', [slug, reason]);
        // The answer does not reveal whether the code exists.
        return c.json({ ok: true });
    });

    // The login check in auth.js runs first. Everyone else sees "not found".
    app.use('/api/admin/*', async (c, next) => {
        if (!c.get('user')?.isAdmin) return c.json({ error: 'Not found' }, 404);
        await next();
    });

    // Admins see what is needed to judge abuse, not other people's scans or leads.
    app.get('/api/admin/overview', async (c) => {
        const users = await db.query(
            `SELECT users.id, users.email, users.name, users.is_disabled, users.created_at,
                    (SELECT COUNT(*) FROM links WHERE links.user_id = users.id) AS link_count
             FROM users WHERE users.email_verified ORDER BY users.created_at DESC LIMIT 200`,
        );
        const links = await db.query(
            `SELECT links.id, links.slug, links.destination_url, links.disabled_by_admin, users.email AS owner,
                    (SELECT COUNT(*) FROM reports WHERE reports.link_id = links.id) AS report_count,
                    (SELECT reason FROM reports WHERE reports.link_id = links.id ORDER BY id DESC LIMIT 1) AS latest_report
             FROM links LEFT JOIN users ON users.id = links.user_id
             ORDER BY report_count DESC, links.created_at DESC LIMIT 200`,
        );
        return c.json({
            users: users.map((u) => ({
                ...u, id: Number(u.id), link_count: Number(u.link_count), is_admin: isAdminEmail(env, u.email),
            })),
            links: links.map((l) => ({ ...l, id: Number(l.id), report_count: Number(l.report_count) })),
        });
    });

    app.patch('/api/admin/links/:id', async (c) => {
        const id = parseId(c.req.param('id'));
        const body = await c.req.json().catch(() => null);
        if (typeof body?.disabled !== 'boolean') return c.json({ error: 'disabled must be true or false' }, 400);
        const rows = id
            ? await db.query('UPDATE links SET disabled_by_admin = $2 WHERE id = $1 RETURNING id', [id, body.disabled])
            : [];
        return rows.length ? c.json({ ok: true }) : c.json({ error: 'Link not found' }, 404);
    });

    app.patch('/api/admin/users/:id', async (c) => {
        const id = parseId(c.req.param('id'));
        const body = await c.req.json().catch(() => null);
        if (typeof body?.disabled !== 'boolean') return c.json({ error: 'disabled must be true or false' }, 400);
        if (id === c.get('user').id) return c.json({ error: 'You cannot disable your own account.' }, 400);
        const rows = id
            ? await db.query('UPDATE users SET is_disabled = $2 WHERE id = $1 RETURNING id', [id, body.disabled])
            : [];
        if (!rows.length) return c.json({ error: 'User not found' }, 404);
        if (body.disabled) await db.query('DELETE FROM sessions WHERE user_id = $1', [id]);
        return c.json({ ok: true });
    });
}
