import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/create-app.js';

test('the site and old generator address open the sign-in page', async () => {
    const app = createApp({ db: { query: async () => [] }, env: {} });
    for (const path of ['/', '/index.html']) {
        const response = await app.request(path);
        assert.equal(response.status, 302, path);
        assert.equal(response.headers.get('location'), '/login.html', path);
    }
});
