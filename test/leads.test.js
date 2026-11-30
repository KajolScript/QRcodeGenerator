import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { createApp } from '../src/create-app.js';
import { createLocalDb } from '../src/lib/local-db.js';
import { migrate } from '../src/lib/schema.js';

const env = {
    ADMIN_PASSWORD: 'test-password-1234',
    SESSION_SECRET: 's'.repeat(40),
    PRIVACY_CONTACT: 'privacy@example.test',
    RETENTION_DAYS: '90',
};
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';
const GOOD = { name: 'Asha Rao', phone: '+91 98765 43210', email: 'asha@example.test', consent: 'yes' };
const TARGET = 'https://example.com/secret-offer';

let db;
let app;
let pending;
let cookie;

before(async () => {
    db = await createLocalDb();
    await migrate(db);
    await migrate(db);
});
after(() => db.close());

beforeEach(async () => {
    await db.query('DELETE FROM links');
    await db.query('DELETE FROM rate_limits');
    pending = [];
    app = createApp({ db, env, waitUntil: (p) => pending.push(p) });
    const login = await app.request('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: env.ADMIN_PASSWORD }),
    });
    cookie = login.headers.get('set-cookie').split(';')[0];
});

const call = (path, method = 'GET', body, target = app) =>
    target.request(path, {
        method,
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
    });

async function createLink(form_mode) {
    const response = await call('/api/links', 'POST', { title: 'Stall', destination_url: TARGET, form_mode });
    assert.equal(response.status, 201);
    return (await response.json()).link;
}

async function open(slug, headers = {}, target = app) {
    const response = await target.request(`/r/${slug}`, { headers: { 'User-Agent': PHONE, ...headers } });
    await Promise.all(pending);
    const html = await response.text();
    return { response, html, token: /name="token" value="([^"]+)"/.exec(html)?.[1] };
}

const submit = (slug, fields, target = app) =>
    target.request(`/r/${slug}/lead`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(fields).toString(),
    });

const count = async (table) => Number((await db.query(`SELECT COUNT(*) AS n FROM ${table}`))[0].n);

test('a required form shows the notice and hides the destination', async () => {
    const link = await createLink('required');
    const { response, html, token } = await open(link.slug);
    assert.equal(response.status, 200);
    assert.ok(token);
    assert.match(html, /privacy@example\.test/);
    assert.match(html, /90 days/);
    assert.ok(!html.includes('secret-offer'));
    assert.ok(!/name="consent"[^>]*checked/.test(html), 'consent must start unticked');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(await count('scans'), 1);
});

test('an optional form can be skipped', async () => {
    const link = await createLink('optional');
    assert.ok((await open(link.slug)).html.includes(`href="${TARGET}"`));
});

test('a valid submission saves the lead with consent and redirects', async () => {
    const link = await createLink('required');
    const { token } = await open(link.slug, { 'x-vercel-ip-country': 'IN', 'x-vercel-ip-city': 'Pune' });
    const response = await submit(link.slug, { ...GOOD, token });
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('location'), TARGET);
    const [row] = await db.query('SELECT * FROM leads');
    assert.equal(row.name, 'Asha Rao');
    assert.ok(row.consented_at && row.consent_version);
    assert.match(row.consent_notice, /I agree/);

    const { leads, total } = await (await call(`/api/links/${link.id}/leads`)).json();
    assert.equal(total, 1);
    assert.equal(leads[0].city, 'Pune');
    const list = await (await call('/api/links')).json();
    assert.equal(list.links[0].lead_count, 1);
});

test('sending the same form twice saves one lead', async () => {
    const link = await createLink('required');
    const { token } = await open(link.slug);
    await submit(link.slug, { ...GOOD, token });
    assert.equal((await submit(link.slug, { ...GOOD, token })).status, 303);
    assert.equal(await count('leads'), 1);
});

test('missing consent and bad details are rejected and nothing is saved', async () => {
    const link = await createLink('required');
    const { token } = await open(link.slug);
    const bad = [
        { ...GOOD, consent: '' },
        { ...GOOD, name: '   ' },
        { ...GOOD, phone: '', email: '' },
        { ...GOOD, phone: 'call me' },
        { ...GOOD, email: 'not-an-email' },
    ];
    for (const fields of bad) {
        const response = await submit(link.slug, { ...fields, token });
        assert.equal(response.status, 400, JSON.stringify(fields));
        assert.ok(!(await response.text()).includes('secret-offer'));
    }
    assert.equal(await count('leads'), 0);
});

test('what a visitor types is escaped when the form is shown again', async () => {
    const link = await createLink('required');
    const { token } = await open(link.slug);
    const response = await submit(link.slug, { ...GOOD, token, name: '"><script>x()</script>', consent: '' });
    assert.ok(!(await response.text()).includes('<script>'));
});

test('forged, expired-looking and borrowed tokens are rejected', async () => {
    const first = await createLink('required');
    const second = await createLink('required');
    const { token } = await open(first.slug);
    const [scanId, expires, signature] = token.split('.');
    const attempts = [
        [first.slug, ''],
        [first.slug, `${Number(scanId) + 1}.${expires}.${signature}`],
        [first.slug, `${scanId}.1.${signature}`],
        [second.slug, token],
    ];
    for (const [slug, value] of attempts) {
        assert.equal((await submit(slug, { ...GOOD, token: value })).status, 400);
    }
    assert.equal(await count('leads'), 0);
});

test('the hidden trap field, oversized input and floods are blocked', async () => {
    const link = await createLink('required');
    const { token } = await open(link.slug);
    assert.equal((await submit(link.slug, { ...GOOD, token, hp_check: 'spam' })).status, 303);
    assert.equal((await submit(link.slug, { ...GOOD, token, name: 'a'.repeat(20000) })).status, 413);
    assert.equal(await count('leads'), 0);
    for (let i = 0; i < 30; i++) await submit(link.slug, { ...GOOD, token });
    assert.equal((await submit(link.slug, { ...GOOD, token })).status, 429);
});

test('bots do not create scans or receive a usable form', async () => {
    const link = await createLink('required');
    const { html, token } = await open(link.slug, { 'User-Agent': 'WhatsApp/2.23 A' });
    assert.equal(token, undefined);
    assert.ok(!html.includes('secret-offer'));
    assert.equal(await count('scans'), 0);
});

test('with the form off, links still redirect directly', async () => {
    const link = await createLink('off');
    assert.equal((await open(link.slug)).response.status, 302);
});

test('the form cannot be enabled without privacy settings', async () => {
    const bare = createApp({ db, env: { ...env, PRIVACY_CONTACT: '' }, waitUntil: (p) => pending.push(p) });
    const body = { title: 'x', destination_url: TARGET, form_mode: 'required' };
    assert.equal((await call('/api/links', 'POST', body, bare)).status, 400);
    const link = await createLink('required');
    // If the settings are removed later, visitors go straight through and nothing is collected.
    assert.equal((await open(link.slug, {}, bare)).response.status, 302);
    assert.equal((await submit(link.slug, { ...GOOD, token: 'x' }, bare)).status, 303);
    assert.equal(await count('leads'), 0);
    assert.equal((await call(`/api/links/${link.id}`, 'PATCH', { form_mode: 'sometimes' })).status, 400);
});

test('changing the notice invalidates forms that showed the old one', async () => {
    const link = await createLink('required');
    const { token } = await open(link.slug);
    const changed = createApp({ db, env: { ...env, RETENTION_DAYS: '365' } });
    assert.equal((await submit(link.slug, { ...GOOD, token }, changed)).status, 400);
});

test('lead routes need a login', async () => {
    for (const [path, method] of [['/api/links/1/leads', 'GET'], ['/api/links/1/leads.csv', 'GET'], ['/api/leads/1', 'DELETE']]) {
        assert.equal((await app.request(path, { method })).status, 401);
    }
});

test('CSV export neutralises formulas and quotes text', async () => {
    const link = await createLink('required');
    const { token } = await open(link.slug);
    await submit(link.slug, { ...GOOD, token, name: '=HYPERLINK("http://bad.test","x")' });
    const response = await call(`/api/links/${link.id}/leads.csv`);
    assert.match(response.headers.get('content-type'), /text\/csv/);
    assert.match(response.headers.get('content-disposition'), /attachment/);
    const csv = await response.text();
    assert.ok(csv.includes('"\'=HYPERLINK(""http://bad.test"",""x"")"'));
    assert.ok(csv.includes('"\'+91 98765 43210"'));
});

test('leads can be deleted, expire, and go with their link', async () => {
    const link = await createLink('required');
    for (let i = 0; i < 3; i++) await submit(link.slug, { ...GOOD, token: (await open(link.slug)).token });
    const { leads } = await (await call(`/api/links/${link.id}/leads`)).json();
    assert.equal((await call(`/api/leads/${leads[0].id}`, 'DELETE')).status, 200);
    assert.equal((await call(`/api/leads/${leads[0].id}`, 'DELETE')).status, 404);

    await db.query("UPDATE leads SET consented_at = now() - interval '91 days' WHERE id = $1", [leads[1].id]);
    assert.equal((await (await call(`/api/links/${link.id}/leads`)).json()).total, 1);

    await call(`/api/links/${link.id}`, 'DELETE');
    assert.equal(await count('leads'), 0);
});

test('stats include breakdowns and hours', async () => {
    const link = await createLink('off');
    await open(link.slug, { 'x-vercel-ip-city': 'Pune', 'x-vercel-ip-country': 'IN' });
    await open(link.slug);
    const stats = await (await call(`/api/links/${link.id}/stats?tz=Asia/Kolkata`)).json();
    assert.deepEqual(stats.breakdowns.os, [{ label: 'iOS', scans: 2 }]);
    assert.deepEqual(stats.breakdowns.city.map((c) => c.label).sort(), ['Pune', 'Unknown']);
    assert.equal(stats.hourly.length, 24);
    assert.equal(stats.hourly.reduce((a, b) => a + b), 2);
});
