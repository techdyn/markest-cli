/**
 * Regression, exit code 5: what is safe to try again - a 429, a
 * 503, a connection that was lost or timed out - ends a `markest site`
 * command with 5, never with 1 or 4, so a script can tell "try again" from
 * "refused" without reading words; and the codes 0 to 4 mean what they did.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { startFakeMarkest } from '../support/fake-markest.mjs';
import { against, makeFolder } from '../support/cli-harness.mjs';
import { EXIT } from '../../src/core/output.mjs';

const IMPORTS = '/api/v2/sites/imports';
const isCreate = (one) => one.path === IMPORTS && one.query.check_only === undefined;

test('the exit codes 0 to 4 keep their numbers, and 5 is temporary', () => {
    assert.deepEqual({ ...EXIT }, { OK: 0, FAILED: 1, USAGE: 2, AWAITING_APPROVAL: 3, REFUSED: 4, TEMPORARY: 5 });
});

test('a 429 and a 503 on a check or a create are exit 5, with the wait the site asked for, and nothing is asked twice', async () => {
    const site = await startFakeMarkest();
    try {
        const folder = await makeFolder({ 'index.html': 'x' });
        const markest = against(site);
        for (const [status, argv, match] of [
            [429, ['site', 'check', folder], (one) => one.path === IMPORTS],
            [503, ['site', 'check', folder], (one) => one.path === IMPORTS],
            [429, ['site', 'import', folder, '--name', 'N', '--slug', 's'], isCreate],
            [503, ['site', 'import', folder, '--name', 'N', '--slug', 's'], isCreate],
        ]) {
            const before = site.requests.length;
            site.answerOnce(match, (req, res) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Retry-After': '17' }); res.end(JSON.stringify({ error: { code: status === 429 ? 'rate_limited' : 'busy', message: 'Later.' } })); });
            const out = await markest([...argv, '--json'], { sleep: async () => { throw new Error('nothing is waited for'); } });
            assert.equal(out.code, 5, status + ' ' + argv[1]);
            assert.equal(JSON.parse(out.stdout).retry_after, 17);
            assert.equal(JSON.parse(out.stdout).status, status);
            assert.match(out.stderr, /It is safe to run the same command again in 17 s\./);
            assert.equal(site.requests.length - before, argv[1] === 'check' ? 1 : 2, 'the refused request is not sent again');
        }
        assert.equal(site.imports.made.length, 0);
    } finally {
        await site.close();
    }
});

test('a connection lost for good is exit 5, on a check and on a create', async () => {
    const site = await startFakeMarkest();
    try {
        const folder = await makeFolder({ 'index.html': 'x' });
        const markest = against(site);
        const sleep = async () => {};
        for (let n = 0; n < 3; n++) site.answerOnce((one) => one.path === IMPORTS, (req) => { req.socket.destroy(); });
        assert.equal((await markest(['site', 'check', folder], { sleep })).code, 5);
        for (let n = 0; n < 2; n++) site.answerOnce(isCreate, (req) => { req.socket.destroy(); });
        const out = await markest(['site', 'import', folder, '--name', 'N', '--slug', 's', '--json'], { sleep });
        assert.equal(out.code, 5);
        assert.equal(JSON.parse(out.stdout).error.code, 'network');
        assert.equal(site.imports.made.length, 0);
    } finally {
        await site.close();
    }
});

test('a refusal as it stands is still 4 and a failure of the site still 1: neither is taken for temporary', async () => {
    const site = await startFakeMarkest();
    try {
        const folder = await makeFolder({ 'index.html': 'x' });
        for (const [status, exit] of [[403, 4], [409, 4], [413, 4], [422, 4], [500, 1], [501, 1]]) {
            site.answerOnce((one) => one.path === IMPORTS, (req, res) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Retry-After': '5' }); res.end(JSON.stringify({ error: { code: 'x', message: 'No.' } })); });
            assert.equal((await against(site)(['site', 'check', folder], { sleep: async () => {} })).code, exit, String(status));
        }
    } finally {
        await site.close();
    }
});
