import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { createApp } from '../src/create-app.js';
import { createLocalDb } from '../src/lib/local-db.js';
import { migrate } from '../src/lib/schema.js';
import { signedInUser } from './helpers.js';

const env = {
    SESSION_SECRET: 's'.repeat(40),
    ADMIN_EMAIL: 'admin@gmail.com',
    SIGNUP_ENABLED: 'true',
    APP_URL: 'http://localhost:3000',
    MAIL_MODE: 'console',
    GOOGLE_CLIENT_ID: 'client-id',
    GOOGLE_CLIENT_SECRET: 'client-secret',
};
const PASSWORD = 'correct horse battery';
const PHONE = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130.0 Mobile Safari/537.36';

let db;
let app;
let mail;
let claims;
const originalLog = console.log;

before(async () => {
    db = await createLocalDb();
    await migrate(db);
});
after(() => db.close());

beforeEach(async () => {
    for (const table of ['users', 'links', 'rate_limits']) await db.query(`DELETE FROM ${table}`);
    mail = [];
    app = build(env);
});

// A pretend Google that returns whatever claims the test sets.
const fakeGoogle = async () => {
    const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return new Response(JSON.stringify({ id_token: `x.${payload}.x` }));
};
const build = (settings) => createApp({ db, env: settings, fetcher: fakeGoogle });

// Captures emails that console mode would print.
async function capturing(work) {
    console.log = (text) => mail.push(String(text));
    try {
        return await work();
    } finally {
        console.log = originalLog;
    }
}

const send = (path, body, cookie = '', method = 'POST', target = app) =>
    capturing(() => target.request(path, {
        method,
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
    }));
const get = (path, cookie) => app.request(path, { headers: { Cookie: cookie } });
const lastToken = () => /set-password\.html#([\w-]+)/.exec(mail.at(-1))[1];
const sessionOf = (response) => /session=[\w-]+/.exec(response.headers.get('set-cookie') ?? '')?.[0];
const users = () => db.query('SELECT * FROM users ORDER BY id');

async function signUp(email) {
    await send('/api/auth/signup', { email, name: 'Asha' });
    return send('/api/auth/set-password', { token: lastToken(), password: PASSWORD });
}

async function googleSignIn(overrides = {}, { tamperState = false } = {}) {
    const begin = await app.request('/api/auth/google');
    const location = new URL(begin.headers.get('location'));
    const cookie = begin.headers.get('set-cookie').split(';')[0];
    claims = {
        iss: 'https://accounts.google.com', aud: 'client-id', exp: Date.now() / 1000 + 300,
        nonce: location.searchParams.get('nonce'), email_verified: true,
        sub: 'google-1', email: 'asha@gmail.com', name: 'Asha', ...overrides,
    };
    const state = tamperState ? 'wrong' : location.searchParams.get('state');
    const original = console.error;
    console.error = () => {};
    try {
        return await app.request(`/api/auth/google/callback?code=abc&state=${state}`, { headers: { Cookie: cookie } });
    } finally {
        console.error = original;
    }
}

test('email sign-up needs the emailed link before the account works', async () => {
    await send('/api/auth/signup', { email: 'Asha@Example.test', name: 'Asha' });
    assert.equal((await send('/api/auth/login', { email: 'asha@example.test', password: PASSWORD })).status, 401);

    const token = lastToken();
    const done = await send('/api/auth/set-password', { token, password: PASSWORD });
    assert.equal(done.status, 200);
    assert.match(done.headers.get('set-cookie'), /HttpOnly/);
    assert.match(done.headers.get('set-cookie'), /Secure/);
    assert.equal((await get('/api/links', sessionOf(done))).status, 200);
    assert.equal((await send('/api/auth/set-password', { token, password: PASSWORD })).status, 400, 'one use only');
    assert.equal((await send('/api/auth/login', { email: 'asha@example.test', password: PASSWORD })).status, 200);

    const [user] = await users();
    assert.ok(!user.password_hash.includes(PASSWORD));
});

test('short passwords are refused and the link stays usable', async () => {
    await send('/api/auth/signup', { email: 'a@example.test', name: 'A' });
    const token = lastToken();
    assert.equal((await send('/api/auth/set-password', { token, password: 'short' })).status, 400);
    assert.equal((await send('/api/auth/set-password', { token, password: PASSWORD })).status, 200);
});

test('sign-up and reset do not reveal whether an account exists', async () => {
    await signUp('a@example.test');
    const known = await (await send('/api/auth/forgot', { email: 'a@example.test' })).json();
    const unknown = await (await send('/api/auth/forgot', { email: 'nobody@example.test' })).json();
    assert.deepEqual(known, unknown);
    const again = await (await send('/api/auth/signup', { email: 'a@example.test', name: 'X' })).json();
    assert.deepEqual(again, known);
});

test('a password reset ends other sessions and logout ends the current one', async () => {
    const first = sessionOf(await signUp('a@example.test'));
    await send('/api/auth/forgot', { email: 'a@example.test' });
    const second = sessionOf(await send('/api/auth/set-password', { token: lastToken(), password: `${PASSWORD} new` }));
    assert.equal((await get('/api/links', first)).status, 401);
    assert.equal((await get('/api/links', second)).status, 200);
    await send('/api/auth/logout', {}, second);
    assert.equal((await get('/api/links', second)).status, 401);
});

test('wrong passwords and email floods are limited', async () => {
    await signUp('a@example.test');
    for (let i = 0; i < 10; i++) await send('/api/auth/login', { email: 'a@example.test', password: 'wrong' });
    assert.equal((await send('/api/auth/login', { email: 'a@example.test', password: PASSWORD })).status, 429);
    for (let i = 0; i < 3; i++) await send('/api/auth/forgot', { email: 'b@example.test' });
    assert.equal((await send('/api/auth/forgot', { email: 'b@example.test' })).status, 429);
});

test('sign-up stays closed unless enabled, except for the admin', async () => {
    app = build({ ...env, SIGNUP_ENABLED: '' });
    assert.equal((await send('/api/auth/signup', { email: 'a@example.test', name: 'A' })).status, 403);
    assert.equal((await send('/api/auth/signup', { email: 'admin@gmail.com', name: 'Me' })).status, 200);
    assert.match((await googleSignIn()).headers.get('location'), /error=closed/);
});

test('printed email links are only possible on a local address', async () => {
    app = build({ ...env, APP_URL: 'https://qr.example.test' });
    assert.equal((await send('/api/auth/signup', { email: 'a@example.test', name: 'A' })).status, 503);
});

test('Google sign-in creates an account and checks what Google returns', async () => {
    const ok = await googleSignIn();
    assert.equal(ok.headers.get('location'), '/dashboard.html');
    assert.equal((await get('/api/links', sessionOf(ok))).status, 200);
    await googleSignIn();
    assert.equal((await users()).length, 1);

    for (const bad of [{ nonce: 'x' }, { aud: 'other' }, { iss: 'https://evil.test' }, { exp: 1 }, { email_verified: false }]) {
        const response = await googleSignIn(bad);
        assert.match(response.headers.get('location'), /error=google/, JSON.stringify(bad));
        assert.equal(sessionOf(response), undefined);
    }
    assert.match((await googleSignIn({}, { tamperState: true })).headers.get('location'), /error=google/);
});

test('Google links to an existing account only when it is safe', async () => {
    await signUp('asha@gmail.com');
    assert.equal((await googleSignIn()).headers.get('location'), '/dashboard.html');
    const [linked] = await users();
    assert.ok(linked.password_hash && linked.google_sub);

    await signUp('someone@outlook.test');
    const refused = await googleSignIn({ sub: 'google-2', email: 'someone@outlook.test' });
    assert.match(refused.headers.get('location'), /error=use-password/);
});

test('users cannot see or change each other\'s data', async () => {
    const alice = await signedInUser(db, 'alice@example.test', { privacy: true });
    const bob = await signedInUser(db, 'bob@example.test', { privacy: true });
    const body = { title: 'Mine', destination_url: 'https://example.com', form_mode: 'off' };
    const { link } = await (await send('/api/links', body, alice.cookie)).json();
    const [lead] = await db.query(
        `INSERT INTO leads (link_id, name, consent_version, consent_notice) VALUES ($1, 'N', 'v', 't') RETURNING id`,
        [link.id],
    );

    assert.deepEqual((await (await get('/api/links', bob.cookie)).json()).links, []);
    for (const path of ['stats', 'leads', 'leads.csv']) {
        assert.equal((await get(`/api/links/${link.id}/${path}`, bob.cookie)).status, 404, path);
    }
    assert.equal((await send(`/api/links/${link.id}`, { title: 'Hacked' }, bob.cookie, 'PATCH')).status, 404);
    assert.equal((await send(`/api/links/${link.id}`, undefined, bob.cookie, 'DELETE')).status, 404);
    assert.equal((await send(`/api/leads/${lead.id}`, undefined, bob.cookie, 'DELETE')).status, 404);
    assert.equal((await db.query('SELECT title FROM links'))[0].title, 'Mine');
    assert.equal((await db.query('SELECT * FROM leads')).length, 1);
    assert.equal((await get('/api/admin/overview', bob.cookie)).status, 404);
});

test('links made before accounts go to the admin only', async () => {
    await db.query("INSERT INTO links (slug, title, destination_url) VALUES ('oldcode', 'Old', 'https://example.com')");
    assert.equal((await app.request('/r/oldcode', { headers: { 'User-Agent': PHONE } })).status, 302);
    const other = sessionOf(await signUp('a@example.test'));
    assert.equal((await (await get('/api/links', other)).json()).links.length, 0);
    const admin = sessionOf(await signUp('admin@gmail.com'));
    assert.equal((await (await get('/api/links', admin)).json()).links[0].slug, 'oldcode');
});

test('new accounts get a warning page, and codes can be reported and disabled', async () => {
    const cookie = sessionOf(await signUp('a@example.test'));
    const body = { title: 'New', destination_url: 'https://example.com/page' };
    const { link } = await (await send('/api/links', body, cookie)).json();
    const open = () => app.request(`/r/${link.slug}`, { headers: { 'User-Agent': PHONE } });

    const warned = await open();
    assert.equal(warned.status, 200);
    assert.match(await warned.text(), /Check this link[\s\S]*example\.com[\s\S]*Report this QR code/);
    await db.query("UPDATE users SET created_at = now() - interval '8 days'");
    assert.equal((await open()).status, 302);

    assert.equal((await send('/api/report', { code: link.slug, reason: 'Looks like a scam' })).status, 200);
    const admin = sessionOf(await signUp('admin@gmail.com'));
    const overview = await (await get('/api/admin/overview', admin)).json();
    assert.equal(overview.links[0].report_count, 1);

    await send(`/api/admin/links/${link.id}`, { disabled: true }, admin, 'PATCH');
    assert.equal((await open()).status, 404);
    await send(`/api/admin/links/${link.id}`, { disabled: false }, admin, 'PATCH');

    const target = overview.users.find((u) => u.email === 'a@example.test');
    await send(`/api/admin/users/${target.id}`, { disabled: true }, admin, 'PATCH');
    assert.equal((await open()).status, 404);
    assert.equal((await get('/api/links', cookie)).status, 401);
    assert.equal((await send('/api/auth/login', { email: 'a@example.test', password: PASSWORD })).status, 401);
});

test('each user has a limit on codes', async () => {
    app = build({ ...env, MAX_LINKS_PER_USER: '2' });
    const user = await signedInUser(db, 'a@example.test');
    const make = () => send('/api/links', { title: 'x', destination_url: 'https://example.com' }, user.cookie);
    assert.equal((await make()).status, 201);
    assert.equal((await make()).status, 201);
    assert.equal((await make()).status, 403);
});

test('deleting an account needs confirmation and removes only that user', async () => {
    const alice = await signedInUser(db, 'alice@example.test');
    const bob = await signedInUser(db, 'bob@example.test');
    const body = { title: 'x', destination_url: 'https://example.com' };
    const { link } = await (await send('/api/links', body, alice.cookie)).json();
    await send('/api/links', body, bob.cookie);
    await db.query(
        `INSERT INTO leads (link_id, name, consent_version, consent_notice) VALUES ($1, 'N', 'v', 't')`,
        [link.id],
    );

    assert.equal((await send('/api/account/delete', { email: 'alice@example.test' })).status, 401);
    assert.equal((await send('/api/account/delete', { email: 'bob@example.test' }, alice.cookie)).status, 400);
    assert.equal((await send('/api/account/delete', { email: 'Alice@example.test' }, alice.cookie)).status, 200);

    assert.equal((await get('/api/links', alice.cookie)).status, 401);
    assert.equal((await users()).length, 1);
    assert.equal((await db.query('SELECT * FROM links')).length, 1);
    assert.equal((await db.query('SELECT * FROM leads')).length, 0);
    assert.equal((await db.query('SELECT * FROM sessions')).length, 1);
});

test('the admin account cannot be deleted from the app', async () => {
    const admin = await signedInUser(db, 'admin@gmail.com');
    assert.equal((await send('/api/account/delete', { email: 'admin@gmail.com' }, admin.cookie)).status, 403);
    assert.equal((await users()).length, 1);
});
