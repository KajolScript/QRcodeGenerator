import { bodyLimit } from 'hono/body-limit';
import { leadPage, messagePage, unavailablePage, warningPage } from '../lib/pages.js';
import { CONSENT_LABEL, deleteExpiredLeads, ownerPrivacy } from '../lib/privacy.js';
import { hit } from '../lib/rate-limit.js';
import { hmac, isAdminEmail, safeEqual } from '../lib/session.js';
import { parseLead, SLUG } from '../lib/validate.js';
import { clientIp, describeDevice, isBot, location } from '../lib/visitor.js';

const FORM_LIFETIME_SECONDS = 30 * 60;
// Generous, because many people at one event may share a network address.
const MAX_SUBMISSIONS = 30;
const WINDOW_SECONDS = 15 * 60;
// Visitors see where a link goes before leaving, while its owner's account is this new.
const NEW_ACCOUNT_MS = 7 * 24 * 60 * 60 * 1000;

export function registerRedirect(app, { db, env, waitUntil }) {
    app.use('/r/*', async (c, next) => {
        c.header('Cache-Control', 'no-store');
        c.header('Referrer-Policy', 'no-referrer');
        c.header('X-Content-Type-Options', 'nosniff');
        // No form-action rule: browsers would also apply it to the redirect after submitting.
        c.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'");
        await next();
    });

    async function findLink(c) {
        const slug = c.req.param('slug').toLowerCase();
        if (!SLUG.test(slug)) return null;
        const [link] = await db.query(
            `SELECT links.id, links.slug, links.destination_url, links.form_mode, links.user_id,
                    users.email AS owner_email, users.created_at AS owner_created_at,
                    users.privacy_contact, users.retention_days
             FROM links LEFT JOIN users ON users.id = links.user_id
             WHERE links.slug = $1 AND links.is_active AND NOT links.disabled_by_admin
               AND NOT COALESCE(users.is_disabled, FALSE)`,
            [slug],
        );
        return link ?? null;
    }

    const isNewAccount = (link) => Boolean(link.owner_email)
        && !isAdminEmail(env, link.owner_email)
        && Date.now() - new Date(link.owner_created_at).getTime() < NEW_ACCOUNT_MS;

    // Ties a form to one scan, one link and the notice that was shown, for a limited time.
    const sign = (linkId, scanId, expires, version) =>
        hmac(env.SESSION_SECRET, `lead:${linkId}:${scanId}:${expires}:${version}`);

    function createToken(linkId, scanId, privacy) {
        const expires = Math.floor(Date.now() / 1000) + FORM_LIFETIME_SECONDS;
        return `${scanId}.${expires}.${sign(linkId, scanId, expires, privacy.version)}`;
    }

    function readToken(token, linkId, privacy) {
        const match = /^([1-9]\d{0,14})\.(\d{1,12})\.([0-9a-f]{64})$/.exec(token ?? '');
        if (!match) return null;
        const [, scanId, expires, signature] = match;
        if (Number(expires) * 1000 < Date.now()) return null;
        return safeEqual(signature, sign(linkId, scanId, expires, privacy.version)) ? Number(scanId) : null;
    }

    async function saveScan(c, linkId, ua) {
        // Without the secret a visitor hash could be reversed by guessing, so none is stored.
        const secret = env.SESSION_SECRET;
        if (!secret) throw new Error('SESSION_SECRET is not set');
        const { deviceType, os, browser } = describeDevice(ua);
        const { country, city } = location(c);
        const visitorHash = hmac(secret, `visitor:${linkId}:${clientIp(c)}:${ua}`);
        const [row] = await db.query(
            `INSERT INTO scans (link_id, device_type, os, browser, country, city, visitor_hash)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
            [linkId, deviceType, os, browser, country, city, visitorHash],
        );
        return Number(row.id);
    }

    const logFailure = (error) => {
        console.error('Scan not saved:', error);
        return null;
    };

    app.get('/r/:slug', async (c) => {
        const link = await findLink(c);
        if (!link) return c.html(unavailablePage, 404);

        const ua = c.req.header('user-agent') ?? '';
        // Hono answers HEAD with the GET handler. Neither HEAD nor bots count as scans.
        const counts = c.req.raw.method === 'GET' && !isBot(ua);
        const privacy = link.form_mode === 'off' ? null : ownerPrivacy(link);
        const warn = isNewAccount(link);

        if (!privacy) {
            if (counts) waitUntil(saveScan(c, link.id, ua).catch(logFailure));
            if (warn) return c.html(warningPage({ slug: link.slug, url: link.destination_url }));
            return c.redirect(link.destination_url, 302);
        }

        const skipUrl = link.form_mode === 'optional' ? link.destination_url : null;
        if (!counts) {
            return c.html(messagePage('Before you continue', 'Open this link in your phone browser to continue.'));
        }
        // The form needs the scan's id, so here the scan is saved before responding.
        const scanId = await saveScan(c, link.id, ua).catch(logFailure);
        // If saving failed, the visitor is not held up.
        if (!scanId) return c.redirect(link.destination_url, 302);
        return c.html(leadPage({
            slug: link.slug, token: createToken(link.id, scanId, privacy), privacy, skipUrl,
            host: warn ? new URL(link.destination_url).host : null,
        }));
    });

    const limitBody = bodyLimit({
        maxSize: 10 * 1024,
        onError: (c) => c.html(messagePage('Too much text', 'Go back and shorten your answers.'), 413),
    });

    app.post('/r/:slug/lead', limitBody, async (c) => {
        const link = await findLink(c);
        if (!link) return c.html(unavailablePage, 404);
        const privacy = link.form_mode === 'off' ? null : ownerPrivacy(link);
        // The form was switched off after this page was opened. Nothing is saved.
        if (!privacy) return c.redirect(link.destination_url, 303);

        const form = await c.req.parseBody().catch(() => ({}));
        const scanId = env.SESSION_SECRET ? readToken(form.token, link.id, privacy) : null;
        if (!scanId) {
            return c.html(messagePage('This form has expired', 'Scan the QR code again to continue.'), 400);
        }
        // Automated senders tend to fill in every field, including the hidden one.
        if (form.hp_check) return c.redirect(link.destination_url, 303);

        const key = hmac(env.SESSION_SECRET, `lead:${clientIp(c)}`);
        if ((await hit(db, key, WINDOW_SECONDS)) > MAX_SUBMISSIONS) {
            return c.html(messagePage('Too many submissions', 'Wait 15 minutes, then scan the QR code again.'), 429);
        }

        const { lead, error } = parseLead(form);
        if (error) {
            const skipUrl = link.form_mode === 'optional' ? link.destination_url : null;
            return c.html(
                leadPage({ slug: link.slug, token: form.token, privacy, skipUrl, values: form, error }),
                400,
            );
        }

        await deleteExpiredLeads(db, link.user_id, privacy);
        // One lead per scan, so sending the same form twice saves it once.
        await db.query(
            `INSERT INTO leads (link_id, scan_id, name, phone, email, consent_version, consent_notice)
             SELECT $1, id, $3, $4, $5, $6, $7 FROM scans WHERE id = $2 AND link_id = $1
             ON CONFLICT (scan_id) DO NOTHING`,
            [link.id, scanId, lead.name, lead.phone, lead.email, privacy.version,
                [...privacy.notice, CONSENT_LABEL].join('\n')],
        );
        return c.redirect(link.destination_url, 303);
    });
}
