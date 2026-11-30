import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { createApp } from '../src/create-app.js';
import { createLocalDb } from '../src/lib/local-db.js';
import { migrate } from '../src/lib/schema.js';
import { signedInUser } from './helpers.js';

const env = { SESSION_SECRET: 's'.repeat(40) };
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC';
const GOOD = {
    color: '#312e81', eyeColor: '#4338ca', background: '#ffffff',
    dots: 'rounded', corners: 'extra-rounded', cornerDots: 'dot', logo: PNG, logoSize: 0.3,
};

let db;
let app;
let alice;
let bob;
let link;

before(async () => {
    db = await createLocalDb();
    await migrate(db);
    await migrate(db);
});
after(() => db.close());

const send = (path, method, body, user = alice) =>
    app.request(path, {
        method,
        headers: { Cookie: user.cookie, 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
    });
const save = (design, user) => send(`/api/links/${link.id}/design`, 'PATCH', { design }, user);
const stored = async () =>
    (await (await send(`/api/links/${link.id}/stats`, 'GET')).json()).link.design;

beforeEach(async () => {
    await db.query('DELETE FROM users');
    await db.query('DELETE FROM links');
    app = createApp({ db, env });
    alice = await signedInUser(db, 'alice@example.test');
    bob = await signedInUser(db, 'bob@example.test');
    ({ link } = await (await send('/api/links', 'POST', { title: 'x', destination_url: 'https://example.com' })).json());
});

test('a design with a logo is saved, returned and can be reset', async () => {
    assert.equal(await stored(), null);
    assert.equal((await save(GOOD)).status, 200);
    assert.deepEqual(await stored(), GOOD);
    assert.equal((await save(null)).status, 200);
    assert.equal(await stored(), null);
});

test('unknown fields are not stored', async () => {
    await save({ ...GOOD, extra: '<script>' });
    assert.deepEqual(await stored(), GOOD);
});

test('unsafe or unreadable designs are refused', async () => {
    const svg = `data:image/svg+xml;base64,${Buffer.from('<svg onload="x()"/>').toString('base64')}`;
    const fakePng = `data:image/png;base64,${Buffer.from('<svg/>').toString('base64')}`;
    const bad = [
        { logo: svg }, { logo: fakePng }, { logo: 'https://example.com/logo.png' },
        { logo: `data:image/png;base64,${Buffer.alloc(130 * 1024).toString('base64')}` },
        { color: 'red' }, { color: '#eeeeee' }, { color: '#ffffff', background: '#000000' },
        { eyeColor: '#fefefe' }, { dots: 'stars' }, { corners: 'x' }, { logoSize: 0.9 },
    ];
    for (const change of bad) {
        assert.equal((await save({ ...GOOD, ...change })).status, 400, JSON.stringify(change).slice(0, 60));
    }
    assert.equal(await stored(), null);
});

test('very large requests are refused', async () => {
    assert.equal((await save({ ...GOOD, logo: 'a'.repeat(300000) })).status, 413);
});

test('another user cannot change a design', async () => {
    assert.equal((await save(GOOD, bob)).status, 404);
    assert.equal(await stored(), null);
});

test('the link list does not carry designs', async () => {
    await save(GOOD);
    const { links } = await (await send('/api/links', 'GET')).json();
    assert.ok(!('design' in links[0]));
});
