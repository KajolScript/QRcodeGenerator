import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { createApp } from '../src/create-app.js';
import { createLocalDb } from '../src/lib/local-db.js';
import { migrate } from '../src/lib/schema.js';
import { signedInUser } from './helpers.js';

const env = { SESSION_SECRET: 's'.repeat(40) };
const PHONE = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36';

let db;
let app;
let pending;
let cookie;

before(async () => {
    db = await createLocalDb();
    await migrate(db);
    await migrate(db); // Running it again must be safe.
});
after(() => db.close());

beforeEach(async () => {
    await db.query('DELETE FROM users');
    await db.query('DELETE FROM links');
    await db.query('DELETE FROM rate_limits');
    pending = [];
    app = createApp({ db, env, waitUntil: (p) => pending.push(p) });
    cookie = (await signedInUser(db, 'owner@example.test')).cookie;
});

function call(path, method = 'GET', body) {
    return app.request(path, {
        method,
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
    });
}

async function createLink(destination_url = 'https://example.com/page') {
    const response = await call('/api/links', 'POST', { title: 'Poster', destination_url });
    assert.equal(response.status, 201);
    return (await response.json()).link;
}

async function scan(slug, headers = {}, method = 'GET') {
    const response = await app.request(`/r/${slug}`, { method, headers: { 'User-Agent': PHONE, ...headers } });
    await Promise.all(pending);
    return response;
}

const stats = async (id) => (await call(`/api/links/${id}/stats?tz=Asia/Kolkata`)).json();

test('account routes reject missing and made-up sessions', async () => {
    for (const value of ['', 'session=made-up']) {
        const response = await app.request('/api/links', { headers: { Cookie: value } });
        assert.equal(response.status, 401);
    }
});

test('login is disabled without a strong session secret', async () => {
    const unset = createApp({ db, env: { SESSION_SECRET: 'short' } });
    assert.equal((await unset.request('/api/links')).status, 503);
});

test('non-JSON writes are rejected', async () => {
    const response = await app.request('/api/links', { method: 'POST', headers: { Cookie: cookie }, body: 'x' });
    assert.equal(response.status, 415);
});

test('unsafe destinations and empty names are rejected', async () => {
    for (const destination_url of ['javascript:alert(1)', 'data:text/html,hi', 'example.com', 'https://a:b@example.com']) {
        const response = await call('/api/links', 'POST', { title: 'x', destination_url });
        assert.equal(response.status, 400, destination_url);
    }
    const response = await call('/api/links', 'POST', { title: '  ', destination_url: 'https://example.com' });
    assert.equal(response.status, 400);
});

test('a scan redirects and is recorded', async () => {
    const link = await createLink();
    const response = await scan(link.slug, { 'x-vercel-ip-country': 'IN', 'x-vercel-ip-city': 'New%20Delhi' });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), 'https://example.com/page');
    assert.equal(response.headers.get('cache-control'), 'no-store');

    const result = await stats(link.id);
    assert.equal(result.total, 1);
    assert.equal(result.daily.length, 30);
    assert.equal(result.daily.at(-1).scans, 1);
    const [row] = result.recent;
    assert.deepEqual(
        [row.device_type, row.os, row.browser, row.country, row.city],
        ['Mobile', 'Android', 'Chrome', 'IN', 'New Delhi'],
    );
});

test('unique visitors are counted by address and browser', async () => {
    const link = await createLink();
    await scan(link.slug, { 'x-real-ip': '203.0.113.1' });
    await scan(link.slug, { 'x-real-ip': '203.0.113.1' });
    await scan(link.slug, { 'x-real-ip': '203.0.113.2' });
    const result = await stats(link.id);
    assert.equal(result.total, 3);
    assert.equal(result.unique_visitors, 2);
    const rows = await db.query('SELECT * FROM scans');
    assert.ok(!JSON.stringify(rows).includes('203.0.113'), 'IP address must not be stored');
});

test('bots and HEAD requests redirect without counting', async () => {
    const link = await createLink();
    assert.equal((await scan(link.slug, { 'User-Agent': 'WhatsApp/2.23.2 A' })).status, 302);
    assert.equal((await scan(link.slug, { 'User-Agent': 'Googlebot/2.1' })).status, 302);
    assert.equal((await scan(link.slug, {}, 'HEAD')).status, 302);
    assert.equal((await stats(link.id)).total, 0);
});

test('a failed scan save does not block the redirect', async () => {
    const link = await createLink();
    const failing = {
        query: (text, params) =>
            text.includes('INSERT INTO scans') ? Promise.reject(new Error('down')) : db.query(text, params),
    };
    app = createApp({ db: failing, env, waitUntil: (p) => pending.push(p) });
    const original = console.error;
    console.error = () => {};
    try {
        assert.equal((await scan(link.slug)).status, 302);
    } finally {
        console.error = original;
    }
});

test('editing changes the destination and pausing disables the link', async () => {
    const link = await createLink();
    await call(`/api/links/${link.id}`, 'PATCH', { destination_url: 'https://example.org/new' });
    assert.equal((await scan(link.slug)).headers.get('location'), 'https://example.org/new');

    await call(`/api/links/${link.id}`, 'PATCH', { is_active: false });
    assert.equal((await scan(link.slug)).status, 404);
    assert.equal((await stats(link.id)).total, 1);

    await call(`/api/links/${link.id}`, 'PATCH', { is_active: true });
    assert.equal((await scan(link.slug)).status, 302);
});

test('deleting a link removes its scans', async () => {
    const link = await createLink();
    await scan(link.slug);
    assert.equal((await call(`/api/links/${link.id}`, 'DELETE')).status, 200);
    assert.equal((await db.query('SELECT * FROM scans')).length, 0);
    assert.equal((await scan(link.slug)).status, 404);
});

test('unknown links and ids return 404', async () => {
    assert.equal((await scan('nothere')).status, 404);
    assert.equal((await scan("x'--")).status, 404);
    for (const id of ['999999', 'abc', '-1']) {
        assert.equal((await call(`/api/links/${id}/stats`)).status, 404);
    }
});

test('the list shows scan counts', async () => {
    const link = await createLink();
    await scan(link.slug);
    const { links } = await (await call('/api/links')).json();
    assert.equal(links[0].scan_count, 1);
});
