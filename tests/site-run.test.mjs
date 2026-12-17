/**
 * The two requests an import is made of (cli/import/site-run): what each
 * sends, that neither waits out a busy site, and when a create is tried
 * again - once, with its key, after an answer that never came - and when it
 * never is.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { ApiError, createClient } from '../src/core/api-client.mjs';
import { Refused } from '../src/core/command-kit.mjs';
import { checkImport, createImport, defaultKey, IMPORTS_PATH, RETRY_MS } from '../src/import/site-run.mjs';

const ZIP = Buffer.from('PK-zip-bytes');
const REPORT = { digest: 'a'.repeat(64), issues: [] };
const MADE = { site: { id: '01ARZ3NDEKTSV4RRFFQ69G5FAV', name: 'N' }, replayed: false };

/** A client that records each request and answers in turn: a value, or an error to throw. */
function scripted(answers) {
    const sent = [];
    return {
        sent,
        async request(method, path, options) {
            sent.push({ method, path, options });
            const next = answers.shift();
            if (next instanceof Error) throw next;
            return next;
        },
    };
}

test('a check sends the zip as the body, says it is a check, does not wait, and may be repeated', async () => {
    const client = scripted([{ status: 200, body: { report: REPORT } }, { status: 200, body: { report: REPORT } }]);
    assert.equal(await checkImport(client, ZIP), REPORT);
    assert.deepEqual(client.sent[0], { method: 'POST', path: '/api/v2/sites/imports', options: { body: ZIP, contentType: 'application/zip', query: { check_only: '1' }, wait: false, idempotent: true } });
    await checkImport(client, ZIP, { format: 'static' });
    assert.deepEqual(client.sent[1].options.query, { check_only: '1', format: 'static' });
    assert.equal(IMPORTS_PATH, '/api/v2/sites/imports');
});

test('a check answered with no report is a failure of its own, exit 1', async () => {
    for (const body of [null, {}, { report: null }, { report: { digest: 'x' } }]) {
        await assert.rejects(checkImport(scripted([{ status: 200, body }]), ZIP), (error) => error instanceof Refused && error.code === 'unreadable' && error.exit === 1 && error.message === 'The site gave no answer this command can read.');
    }
});

test('a create sends only what was said, with its key in a header, and does not wait', async () => {
    const client = scripted([{ status: 201, body: MADE }, { status: 201, body: MADE }]);
    assert.equal(await createImport(client, ZIP, { name: 'N', slug: 's', idempotencyKey: 'k1' }), MADE);
    assert.deepEqual(client.sent[0], { method: 'POST', path: '/api/v2/sites/imports', options: { body: ZIP, contentType: 'application/zip', query: { name: 'N', slug: 's' }, headers: { 'Idempotency-Key': 'k1' }, wait: false } });
    assert.equal(client.sent[0].options.idempotent, undefined, 'never repeated by the client itself');
    await createImport(client, ZIP, { name: 'N', slug: 's', workspace: 'W', format: 'static', approvedDigest: 'd', acknowledge: true, sourceLabel: 'L', licence: 'MIT', idempotencyKey: 'k2' });
    assert.deepEqual(client.sent[1].options.query, { name: 'N', slug: 's', workspace: 'W', format: 'static', approved_digest: 'd', acknowledge_sensitive: '1', source_label: 'L', licence: 'MIT' });
});

test('a create whose answer never came is tried again once, with the same key, after a pause', async () => {
    for (const failure of [new ApiError('lost', { lost: true }), new ApiError('bad gateway', { status: 502 }), new ApiError('gateway timeout', { status: 504 })]) {
        const waits = [];
        const client = scripted([failure, { status: 200, body: { ...MADE, replayed: true } }]);
        const made = await createImport(client, ZIP, { name: 'N', slug: 's', idempotencyKey: 'k1' }, { sleep: async (ms) => { waits.push(ms); } });
        assert.equal(made.replayed, true);
        assert.deepEqual(waits, [RETRY_MS]);
        assert.equal(RETRY_MS, 1000);
        assert.equal(client.sent.length, 2);
        assert.deepEqual(client.sent[1], client.sent[0], 'the same request, key and all');
        assert.equal(client.sent[1].options.headers['Idempotency-Key'], 'k1');
    }
});

test('a second failure is the answer: a create is tried again once, never twice', async () => {
    const lost = new ApiError('lost again', { lost: true });
    const client = scripted([new ApiError('lost', { lost: true }), lost, { status: 201, body: MADE }]);
    await assert.rejects(createImport(client, ZIP, { name: 'N', slug: 's', idempotencyKey: 'k1' }, { sleep: async () => {} }), (error) => error === lost);
    assert.equal(client.sent.length, 2);
});

test('a create with no key is never tried again, whatever went wrong', async () => {
    for (const key of [null, undefined, '']) {
        const lost = new ApiError('lost', { lost: true });
        const waits = [];
        const client = scripted([lost, { status: 201, body: MADE }]);
        await assert.rejects(createImport(client, ZIP, { name: 'N', slug: 's', idempotencyKey: key }, { sleep: async (ms) => { waits.push(ms); } }), (error) => error === lost);
        assert.equal(client.sent.length, 1, 'one request, and no more');
        assert.deepEqual(waits, []);
        assert.deepEqual(client.sent[0].options.headers, {}, 'and no key header is sent');
    }
});

test('a refusal the site gave is never tried again, key or not', async () => {
    for (const refusal of [new ApiError('busy', { status: 503 }), new ApiError('slow', { status: 429 }), new ApiError('no', { status: 409 }), new ApiError('broken', { status: 500 }), new ApiError('bad', { status: 400 }), new TypeError('a mistake of the command\'s own')]) {
        const client = scripted([refusal, { status: 201, body: MADE }]);
        await assert.rejects(createImport(client, ZIP, { name: 'N', slug: 's', idempotencyKey: 'k1' }, { sleep: async () => { throw new Error('nothing is waited for'); } }), (error) => error === refusal);
        assert.equal(client.sent.length, 1);
    }
});

test('a create answered with no site is a failure of its own', async () => {
    for (const body of [null, {}, { site: null }, { site: { id: 7 } }]) {
        await assert.rejects(createImport(scripted([{ status: 201, body }]), ZIP, { name: 'N', slug: 's', idempotencyKey: 'k' }), (error) => error instanceof Refused && error.exit === 1 && error.code === 'unreadable');
    }
});

test('the pause before a retry is a real one when none is handed in', async () => {
    const client = scripted([new ApiError('lost', { lost: true }), { status: 201, body: MADE }]);
    const started = Date.now();
    await createImport(client, ZIP, { name: 'N', slug: 's', idempotencyKey: 'k' });
    assert.ok(Date.now() - started >= RETRY_MS - 50);
});

test('a request that times out is a lost connection, so a check comes out as one that may be tried again', async () => {
    const server = createServer(() => { /* never answers */ });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
        const client = createClient({ baseUrl: 'http://127.0.0.1:' + server.address().port, key: 'k', sleep: async () => {}, timeoutMs: 40 });
        await assert.rejects(checkImport(client, ZIP), (error) => error instanceof ApiError && error.lost === true);
        assert.equal(client.requests, 3, 'a check is repeated; then the loss is the answer');
    } finally {
        server.closeAllConnections?.();
        await new Promise((resolve) => server.close(resolve));
    }
});

test('the default key is a SHA-256 over the zip\'s own digest, the name, the slug and the workspace', () => {
    // Pinned: a command updated between two tries must still send the key it sent before
    assert.equal(defaultKey({ zip: ZIP, name: 'N', slug: 's', workspace: null }), 'bba722dd95e484872c1120abb6ae269cb515941b5f1699d970bebdbaef7075d7');
    assert.equal(defaultKey({ zip: ZIP, name: 'N', slug: 's', workspace: null }), createHash('sha256').update(JSON.stringify(['markest-cli-site-import', createHash('sha256').update(ZIP).digest('hex'), 'N', 's', ''])).digest('hex'));
    assert.equal(defaultKey({ zip: ZIP, name: 'N', slug: 's', workspace: '' }), defaultKey({ zip: ZIP, name: 'N', slug: 's', workspace: null }), 'no workspace is your own space, however it is said');
});
