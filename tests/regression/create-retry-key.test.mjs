/**
 * Regression: a create is never sent a second time without the key
 * that makes the second the same as the first. With its key - the one made
 * from the files, the name, the slug and the workspace, or the one given -
 * a create whose answer never came is sent once more, key and bytes
 * unchanged, and the site answers with the draft it already made. Without a
 * key it is sent once, whatever happened to the answer.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { startFakeMarkest } from '../support/fake-markest.mjs';
import { against, KEY, makeFolder } from '../support/cli-harness.mjs';
import { createClient } from '../../src/core/api-client.mjs';
import { createImport, defaultKey } from '../../src/import/site-run.mjs';
import { readSiteInput } from '../../src/import/site-input.mjs';

const IMPORTS = '/api/v2/sites/imports';
const creates = (site) => site.requests.filter((one) => one.path === IMPORTS && one.query.check_only === undefined);

test('a create whose answer was lost after the site made the draft is sent again with the same key, and one site is made', async () => {
    const site = await startFakeMarkest();
    try {
        const folder = await makeFolder({ 'index.html': '<h1>Home</h1>' });
        // The site makes the draft, and the answer is lost on its way back
        site.answerOnce((one) => one.path === IMPORTS && one.query.check_only === undefined, async (req, res, record, proceed) => {
            const kept = { writeHead() {}, end() {} };
            site.imports.answerImport(req, kept, record, () => {});
            req.socket.destroy();
            void proceed;
        });
        const waits = [];
        const out = await against(site)(['site', 'import', folder, '--name', 'N', '--slug', 's', '--json'], { sleep: async (ms) => { waits.push(ms); } });
        assert.equal(out.code, 0, out.stderr);
        const sent = creates(site);
        assert.equal(sent.length, 2, 'sent once more');
        assert.deepEqual(waits, [1000]);
        const { zip } = await readSiteInput(folder);
        const key = defaultKey({ zip, name: 'N', slug: 's', workspace: null });
        assert.equal(sent[0].headers['idempotency-key'], key);
        assert.equal(sent[1].headers['idempotency-key'], key, 'with the same key');
        assert.ok(sent[1].bytes.equals(sent[0].bytes), 'and the same bytes');
        assert.deepEqual(sent[1].query, sent[0].query);
        assert.equal(site.imports.made.length, 1, 'one site, not two');
        assert.equal(JSON.parse(out.stdout).replayed, true);
        assert.ok(!(out.stdout + out.stderr).includes(key), 'and the key is not printed');
    } finally {
        await site.close();
    }
});

test('a create is sent again once and no more', async () => {
    const site = await startFakeMarkest();
    try {
        for (let n = 0; n < 5; n++) site.answerOnce((one) => one.path === IMPORTS && one.query.check_only === undefined, (req) => { req.socket.destroy(); });
        const out = await against(site)(['site', 'import', await makeFolder({ 'index.html': 'x' }), '--name', 'N', '--slug', 's', '--idempotency-key', 'given-key'], { sleep: async () => {} });
        assert.equal(out.code, 5);
        assert.equal(creates(site).length, 2);
        assert.deepEqual(creates(site).map((one) => one.headers['idempotency-key']), ['given-key', 'given-key']);
    } finally {
        await site.close();
    }
});

test('a create with no key is sent once, even when its answer never came', async () => {
    const site = await startFakeMarkest();
    try {
        const { zip } = await readSiteInput(await makeFolder({ 'index.html': 'x' }));
        const client = createClient({ baseUrl: site.url, key: KEY, sleep: async () => {} });
        for (const drop of [(req) => { req.socket.destroy(); }, (req, res) => { res.writeHead(502); res.end(); }, (req, res) => { res.writeHead(504); res.end(); }]) {
            const before = creates(site).length;
            site.answerOnce((one) => one.path === IMPORTS, drop);
            await assert.rejects(createImport(client, zip, { name: 'N', slug: 's', idempotencyKey: null }, { sleep: async () => { throw new Error('nothing is waited for'); } }));
            assert.equal(creates(site).length - before, 1, 'one request');
            assert.equal(creates(site).at(-1).headers['idempotency-key'], undefined);
        }
        assert.equal(site.imports.made.length, 0);
    } finally {
        await site.close();
    }
});
