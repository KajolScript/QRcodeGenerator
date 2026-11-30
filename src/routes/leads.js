import { toCsv } from '../lib/csv.js';
import { deleteExpiredLeads, ownerPrivacy } from '../lib/privacy.js';
import { parseId } from '../lib/validate.js';

const SELECT = `
    SELECT leads.id, leads.name, leads.phone, leads.email, leads.consented_at, leads.consent_version,
           scans.device_type, scans.os, scans.browser, scans.city, scans.country
    FROM leads LEFT JOIN scans ON scans.id = leads.scan_id
    WHERE leads.link_id = $1
    ORDER BY leads.consented_at DESC, leads.id DESC`;

// All routes here are behind the login check in auth.js.
export function registerLeads(app, { db }) {
    async function findLink(c) {
        const id = parseId(c.req.param('id'));
        const [link] = id
            ? await db.query('SELECT id, slug FROM links WHERE id = $1 AND user_id = $2', [id, c.get('user').id])
            : [];
        return link ? { id, slug: link.slug } : null;
    }

    app.get('/api/links/:id/leads', async (c) => {
        const link = await findLink(c);
        if (!link) return c.json({ error: 'Link not found' }, 404);
        await deleteExpiredLeads(db, c.get('user').id, ownerPrivacy(c.get('user')));
        const [{ total }] = await db.query('SELECT COUNT(*) AS total FROM leads WHERE link_id = $1', [link.id]);
        const rows = await db.query(`${SELECT} LIMIT 500`, [link.id]);
        return c.json({ total: Number(total), leads: rows.map((row) => ({ ...row, id: Number(row.id) })) });
    });

    app.get('/api/links/:id/leads.csv', async (c) => {
        const link = await findLink(c);
        if (!link) return c.json({ error: 'Link not found' }, 404);
        await deleteExpiredLeads(db, c.get('user').id, ownerPrivacy(c.get('user')));
        const rows = await db.query(SELECT, [link.id]);
        const csv = toCsv(
            ['Name', 'Phone', 'Email', 'Consented at (UTC)', 'Notice version', 'Device', 'System', 'Browser', 'City', 'Country'],
            rows.map((r) => [r.name, r.phone, r.email, new Date(r.consented_at), r.consent_version,
                r.device_type, r.os, r.browser, r.city, r.country]),
        );
        c.header('Content-Type', 'text/csv; charset=utf-8');
        c.header('Content-Disposition', `attachment; filename="leads-${link.slug}.csv"`);
        return c.body(csv);
    });

    app.delete('/api/leads/:id', async (c) => {
        const id = parseId(c.req.param('id'));
        const rows = id
            ? await db.query(
                `DELETE FROM leads WHERE id = $1
                 AND link_id IN (SELECT id FROM links WHERE user_id = $2) RETURNING id`,
                [id, c.get('user').id],
            )
            : [];
        return rows.length ? c.json({ ok: true }) : c.json({ error: 'Lead not found' }, 404);
    });
}
