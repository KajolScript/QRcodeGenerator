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
    logoPlacement: 'center', logoShape: 'rounded', logoColor: null, codeShape: 'square', frame: 'none',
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

test('logo positions and shapes are limited to known values', async () => {
    for (const change of [{ logoPlacement: 'below', logoShape: 'circle' }, { logoPlacement: 'corner', logoShape: 'none' }]) {
        assert.equal((await save({ ...GOOD, ...change })).status, 200);
    }
    for (const change of [{ logoPlacement: 'left' }, { logoShape: 'star' }]) {
        assert.equal((await save({ ...GOOD, ...change })).status, 400);
    }
});

test('a logo can have its own background colour', async () => {
    assert.equal((await save({ ...GOOD, logoColor: '#fde68a' })).status, 200);
    assert.equal((await stored()).logoColor, '#fde68a');
    for (const logoColor of ['yellow', '#fff', '', 5, 'url(#x)']) {
        assert.equal((await save({ ...GOOD, logoColor })).status, 400);
    }
});

test('designs saved without a position get a centred logo', async () => {
    const { logoPlacement, logoShape, ...older } = GOOD;
    await save(older);
    assert.deepEqual(await stored(), GOOD);
});

const history = async (query = '', user) =>
    send(`/api/links/${link.id}/revisions${query}`, 'GET', undefined, user);

test('shapes and frames are limited to known values', async () => {
    assert.equal((await save({ ...GOOD, codeShape: 'circle', frame: 'banner' })).status, 200);
    for (const change of [{ codeShape: 'heart' }, { frame: 'star' }]) {
        assert.equal((await save({ ...GOOD, ...change })).status, 400);
    }
});

test('every changed design is kept, newest first', async () => {
    assert.equal((await (await save(GOOD)).json()).revision, 1);
    assert.equal((await (await save(GOOD)).json()).revision, 1, 'saving the same design adds nothing');
    assert.equal((await (await save({ ...GOOD, dots: 'dots' })).json()).revision, 2);
    assert.equal((await (await save(GOOD)).json()).revision, 3, 'going back is a new version');
    await save({ ...GOOD, color: 'red' });

    const result = await (await history()).json();
    assert.equal(result.total, 3);
    assert.deepEqual(result.revisions.map((r) => r.revision), [3, 2, 1]);
    assert.equal(result.revisions[1].design.dots, 'dots');
    assert.deepEqual(result.revisions[2].design, GOOD);
});

test('versions come a few at a time and only the latest 50 are kept', async () => {
    for (let i = 0; i < 53; i++) await save({ ...GOOD, logoSize: i % 2 ? 0.2 : 0.3 });
    const first = await (await history()).json();
    assert.equal(first.total, 50);
    assert.equal(first.revisions.length, 6);
    assert.equal(first.revisions[0].revision, 53);
    assert.ok(first.more);
    const next = await (await history(`?before=${first.revisions.at(-1).revision}`)).json();
    assert.equal(next.revisions[0].revision, 47);
    const last = await (await history('?before=8')).json();
    assert.deepEqual(last.revisions.map((r) => r.revision), [7, 6, 5, 4]);
    assert.ok(!last.more);
});

test('versions are private and go when the code is deleted', async () => {
    await save(GOOD);
    assert.equal((await history('', bob)).status, 404);
    assert.equal((await app.request(`/api/links/${link.id}/revisions`)).status, 401);
    await send(`/api/links/${link.id}`, 'DELETE');
    assert.equal((await db.query('SELECT * FROM design_revisions')).length, 0);
});

test('a design saved before versions existed becomes version 1', async () => {
    await db.query('UPDATE links SET design = $2 WHERE id = $1', [link.id, JSON.stringify(GOOD)]);
    await migrate(db);
    await migrate(db);
    const result = await (await history()).json();
    assert.equal(result.total, 1);
    assert.deepEqual(result.revisions[0].design, GOOD);
});
