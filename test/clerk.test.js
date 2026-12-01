import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { createApp } from '../src/create-app.js';
import { createClerk, frontendHost } from '../src/lib/clerk.js';
import { createLocalDb } from '../src/lib/local-db.js';
import { migrate } from '../src/lib/schema.js';

const env = { SESSION_SECRET: 's'.repeat(40), ADMIN_EMAIL: 'admin@gmail.com', SIGNUP_ENABLED: 'true' };
const key = (kind, host) => `pk_${kind}_${Buffer.from(`${host}$`).toString('base64')}`;

let db;
let app;
let profiles;
let deleted;

// A pretend Clerk: the token "good-<id>" belongs to user <id>.
const clerk = {
    publishableKey: 'pk_test_x',
    host: 'x.clerk.accounts.dev',
    verify: async (request) => /^Bearer good-(\w+)$/.exec(request.headers.get('authorization'))?.[1] ?? null,
    profile: async (id) => profiles[id] ?? null,
    deleteUser: async (id) => deleted.push(id),
};

before(async () => {
    db = await createLocalDb();
    await migrate(db);
    await migrate(db);
});
after(() => db.close());

beforeEach(async () => {
    for (const table of ['users', 'links', 'rate_limits']) await db.query(`DELETE FROM ${table}`);
    profiles = {
        a: { email: 'asha@example.test', name: 'Asha' },
        admin: { email: 'admin@gmail.com', name: 'Admin' },
    };
    deleted = [];
    app = createApp({ db, env, clerk });
});

const post = (path, body = {}, headers = {}, target = app) =>
    target.request(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
    });
const signIn = (token, target) => post('/api/auth/clerk', {}, { Authorization: `Bearer ${token}` }, target);
const cookieOf = (response) => /session=[\w-]+/.exec(response.headers.get('set-cookie') ?? '')?.[0];
const links = async (cookie) => app.request('/api/links', { headers: { Cookie: cookie } });

test('only well-formed publishable keys are accepted', () => {
    assert.equal(frontendHost(key('test', 'happy-cat-12.clerk.accounts.dev')), 'happy-cat-12.clerk.accounts.dev');
    for (const bad of ['', 'sk_test_abc', key('test', 'evil.example.com'), key('test', 'a.clerk.accounts.dev/x')]) {
        assert.equal(frontendHost(bad), null, bad);
    }
    assert.equal(createClerk({ CLERK_PUBLISHABLE_KEY: key('test', 'a.clerk.accounts.dev') }), null);
});

test('a verified Clerk token creates an account and a working session', async () => {
    const response = await signIn('good-a');
    assert.equal(response.status, 200);
    assert.equal((await links(cookieOf(response))).status, 200);
    await signIn('good-a');
    assert.equal((await db.query('SELECT * FROM users')).length, 1);
});

test('missing, invalid and cookie-only tokens are refused', async () => {
    for (const headers of [{}, { Authorization: 'Bearer nope' }, { Cookie: '__session=good-a' }]) {
        const response = await post('/api/auth/clerk', {}, headers);
        assert.equal(response.status, 401);
        assert.equal(cookieOf(response), undefined);
    }
});

test('an unverified email cannot sign in', async () => {
    assert.equal((await signIn('good-unverified')).status, 403);
    assert.equal((await db.query('SELECT * FROM users')).length, 0);
});

test('sign-up stays closed unless enabled, except for the admin', async () => {
    const closed = createApp({ db, env: { ...env, SIGNUP_ENABLED: '' }, clerk });
    assert.equal((await signIn('good-a', closed)).status, 403);
    assert.equal((await signIn('good-admin', closed)).status, 200);
});

test('the admin receives old links, and another Clerk user cannot take over an email', async () => {
    await db.query("INSERT INTO links (slug, title, destination_url) VALUES ('oldcode', 'Old', 'https://example.com')");
    const admin = cookieOf(await signIn('good-admin'));
    assert.equal((await (await links(admin)).json()).links[0].slug, 'oldcode');
    profiles.other = { email: 'admin@gmail.com', name: 'Impostor' };
    assert.equal((await signIn('good-other')).status, 403);
});

test('a returning user signs in without another call to Clerk for their profile', async () => {
    await signIn('good-a');
    delete profiles.a;
    const response = await signIn('good-a');
    assert.equal(response.status, 200);
    assert.ok(cookieOf(response));
});

test('disabled accounts cannot sign in', async () => {
    await signIn('good-a');
    await db.query('UPDATE users SET is_disabled = TRUE');
    assert.equal((await signIn('good-a')).status, 403);
});

test('other sign-in routes are off while Clerk is in use', async () => {
    for (const path of ['/api/auth/login', '/api/auth/signup', '/api/auth/forgot', '/api/auth/set-password']) {
        assert.equal((await post(path)).status, 404, path);
    }
    assert.equal((await app.request('/api/auth/google')).status, 404);
    const options = await (await app.request('/api/auth/options')).json();
    assert.equal(options.clerk.host, clerk.host);
    assert.ok(!JSON.stringify(options).includes('sk_'));
});

test('without Clerk keys the Clerk route is off', async () => {
    const plain = createApp({ db, env });
    assert.equal((await signIn('good-a', plain)).status, 404);
});

test('deleting an account also removes the Clerk user', async () => {
    const cookie = cookieOf(await signIn('good-a'));
    const response = await post('/api/account/delete', { email: 'asha@example.test' }, { Cookie: cookie });
    assert.equal(response.status, 200);
    assert.deepEqual(deleted, ['a']);
    assert.equal((await db.query('SELECT * FROM users')).length, 0);
});
