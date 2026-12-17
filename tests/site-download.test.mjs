/**
 * `markest site download` against a stand-in for the site (cli/import/
 * site-download): the link asked of the agent tool, the zip fetched from it
 * with no credential and only from the site that was asked, written where a
 * file may be, and the link never printed.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFakeMarkest } from './support/fake-markest.mjs';
import { against, KEY } from './support/cli-harness.mjs';
import { zipOf } from '../src/import/site-zip.mjs';
import { pathOnSite } from '../src/import/site-download.mjs';
import { Refused } from '../src/core/command-kit.mjs';

const ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const ZIP = zipOf([{ name: 'site.json', bytes: Buffer.from('{}') }, { name: 'source/index.html', bytes: Buffer.from('<h1>Home</h1>') }]);
const fresh = () => mkdtemp(join(tmpdir(), 'markest-site-'));

/** A site whose download tool answers with a signed link of its own. */
async function withSite(options, body) {
    let site = null;
    const link = (args) => ({ site_id: args.site_id, which: args.which, url: site.url + '/site-download/' + args.site_id + '/' + 'f'.repeat(32) + '/' + args.which + '?_expiration=1900000000&_hash=signed', expires_at: '2026-12-16T10:10:00+00:00' });
    site = await startFakeMarkest({ siteZip: ZIP, ...options, tools: { markest_site_download_link: link, ...(options.tools ?? {}) } });
    try {
        await body(site, against(site));
    } finally {
        await site.close();
    }
}

test('a site is written as the zip the site sent: the draft by default, to the file asked for', async () => {
    await withSite({}, async (site, markest) => {
        const out = join(await fresh(), 'mine.zip');
        const done = await markest(['site', 'download', ID.toLowerCase(), '--out', out]);
        assert.equal(done.code, 0, done.stderr);
        assert.equal(done.stdout, 'Wrote ' + out + ' (' + ZIP.length + ' bytes): the draft version of site ' + ID + '.\n');
        assert.equal(done.stderr, '');
        assert.ok((await readFile(out)).equals(ZIP));
        assert.deepEqual(site.agent.calls, [{ name: 'markest_site_download_link', args: { site_id: ID, which: 'draft' } }]);
        const [asked, fetched] = site.requests;
        assert.equal(site.requests.length, 2);
        assert.equal(asked.path, '/mcp');
        assert.equal(asked.headers.authorization, 'Bearer ' + KEY);
        assert.equal(fetched.method, 'GET');
        assert.equal(fetched.path, '/site-download/' + ID + '/' + 'f'.repeat(32) + '/draft');
        assert.deepEqual(fetched.query, { _expiration: '1900000000', _hash: 'signed' }, 'the link as it was given');
        assert.equal(fetched.headers.authorization, undefined, 'the link is its own credential: none is sent with it');
        assert.equal(fetched.headers.accept, 'application/zip');
        for (const one of site.requests) assert.ok(!JSON.stringify([one.path, one.query]).includes(KEY));
    });
});

test('--live asks for the live version, --json says what was written, and the link is never printed', async () => {
    await withSite({}, async (site, markest) => {
        const out = join(await fresh(), 'live.zip');
        const done = await markest(['site', 'download', ID, '--live', '--out', out, '--json']);
        assert.equal(done.code, 0);
        assert.deepEqual(JSON.parse(done.stdout), { site_id: ID, which: 'live', file: out, bytes: ZIP.length });
        assert.equal(site.agent.calls[0].args.which, 'live');
        assert.equal(site.requests[1].path.endsWith('/live'), true);
        assert.ok(!(done.stdout + done.stderr).includes('_hash') && !(done.stdout + done.stderr).includes('site-download'));
    });
});

test('with no --out the file is named for the site and the version, in the folder the command runs in', async () => {
    await withSite({}, async (site, markest) => {
        const dir = await fresh();
        const before = process.cwd();
        process.chdir(dir);
        try {
            assert.equal((await markest(['site', 'download', ID])).code, 0);
            assert.equal((await markest(['site', 'download', ID, '--live', '--json'])).code, 0);
        } finally {
            process.chdir(before);
        }
        assert.deepEqual((await readdir(dir)).sort(), ['site-' + ID + '-draft.zip', 'site-' + ID + '-live.zip']);
    });
});

test('a file already there is refused before the site is asked anything, unless --force', async () => {
    await withSite({}, async (site, markest) => {
        const out = join(await fresh(), 'site.zip');
        await writeFile(out, 'old');
        const refused = await markest(['site', 'download', ID, '--out', out]);
        assert.equal(refused.code, 4);
        assert.equal(refused.stdout, '');
        assert.equal(refused.stderr, 'markest: ' + out + ' is already there: --force writes over it. (exists)\n');
        assert.equal(site.requests.length, 0, 'a download counts toward the site\'s limit, so none is asked for');
        assert.equal(await readFile(out, 'utf8'), 'old');
        const json = await markest(['site', 'download', ID, '--out', out, '--json']);
        assert.deepEqual(JSON.parse(json.stdout), { error: { code: 'exists', message: out + ' is already there: --force writes over it.' }, status: null });
        const forced = await markest(['site', 'download', ID, '--out', out, '--force']);
        assert.equal(forced.code, 0);
        assert.ok((await readFile(out)).equals(ZIP));
    });
});

test('what the tool refuses is refused as it stands: exit 4, in its words', async () => {
    await withSite({ tools: { markest_site_download_link: () => ({ refuse: 'This site is not live, so there is no live version of it to download.' }) } }, async (site, markest) => {
        const dir = await fresh();
        const out = await markest(['site', 'download', ID, '--live', '--out', join(dir, 'x.zip'), '--json']);
        assert.equal(out.code, 4);
        assert.deepEqual(JSON.parse(out.stdout), { error: { code: 'refused', message: 'This site is not live, so there is no live version of it to download.' }, status: null });
        assert.deepEqual(await readdir(dir), [], 'nothing was written');
    });
    await withSite({ agentAccess: false }, async (site, markest) => {
        const out = await markest(['site', 'download', ID, '--out', join(await fresh(), 'x.zip'), '--json']);
        assert.equal(out.code, 4);
        assert.deepEqual(JSON.parse(out.stdout), { error: { code: 'http_403', message: 'Agent access is not included in your plan.' }, status: 403 });
    });
});

test('a link to anywhere but the site that was asked is not followed', async () => {
    const elsewhere = await startFakeMarkest({ siteZip: ZIP });
    try {
        for (const url of [elsewhere.url + '/site-download/x?_hash=signed', 'not a link', undefined, 'file:///etc/passwd']) {
            await withSite({ tools: { markest_site_download_link: () => ({ url }) } }, async (site, markest) => {
                const dir = await fresh();
                const out = await markest(['site', 'download', ID, '--out', join(dir, 'x.zip')]);
                assert.equal(out.code, 4, String(url));
                assert.match(out.stderr, /^markest: The site gave (a link to another address, which is not followed|no link to download from)\. \(refused\)\n$/);
                assert.equal(site.requests.length, 1, 'only the tool was asked');
                assert.deepEqual(await readdir(dir), []);
            });
        }
        assert.equal(elsewhere.requests.length, 0, 'and nothing was fetched from the other address');
    } finally {
        await elsewhere.close();
    }
    assert.equal(pathOnSite('https://marke.st/site-download/a/b/draft?_hash=h&_expiration=1', 'https://marke.st'), '/site-download/a/b/draft?_hash=h&_expiration=1');
    assert.throws(() => pathOnSite('https://marke.st.evil.test/x', 'https://marke.st'), (error) => error instanceof Refused && error.message === 'The site gave a link to another address, which is not followed.');
    assert.throws(() => pathOnSite('http://marke.st/x', 'https://marke.st'), Refused, 'the same name over http is another address');
    assert.throws(() => pathOnSite('https://marke.st:8443/x', 'https://marke.st'), Refused);
    assert.throws(() => pathOnSite(null, 'https://marke.st'), (error) => error instanceof Refused && error.message === 'The site gave no link to download from.');
});

test('what comes back from the link is written only when it is a zip; a link that has ended is refused', async () => {
    for (const body of [Buffer.from('<html>Sign in</html>'), Buffer.from('PK'), Buffer.alloc(0), Buffer.from([0x50, 0x4b, 0x05, 0x06, 0, 0])]) {
        await withSite({ siteZip: body }, async (site, markest) => {
            const dir = await fresh();
            const out = await markest(['site', 'download', ID, '--out', join(dir, 'x.zip')]);
            assert.equal(out.code, 4);
            assert.equal(out.stderr, 'markest: What the site sent is not a zip; nothing was written. (refused)\n');
            assert.deepEqual(await readdir(dir), []);
        });
    }
    await withSite({ siteZip: null }, async (site, markest) => {
        const out = await markest(['site', 'download', ID, '--out', join(await fresh(), 'x.zip'), '--json']);
        assert.equal(out.code, 4);
        assert.deepEqual(JSON.parse(out.stdout), { error: { code: 'http_404', message: 'Not found.' }, status: 404 });
    });
});

test('a busy site and a lost connection are exit 5; the zip is fetched again after a lost connection', async () => {
    await withSite({}, async (site, markest) => {
        const waits = [];
        const sleep = async (ms) => { waits.push(ms); };
        const dir = await fresh();
        site.answerOnce((one) => one.path.startsWith('/site-download/'), (req) => { req.socket.destroy(); });
        const again = await markest(['site', 'download', ID, '--out', join(dir, 'a.zip')], { sleep });
        assert.equal(again.code, 0, again.stderr);
        assert.deepEqual(waits, [1000]);
        assert.equal(site.agent.calls.length, 1, 'the link is asked for once');

        for (let n = 0; n < 6; n++) site.answerOnce((one) => one.path === '/mcp', (req, res) => { res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '2' }); res.end(JSON.stringify({ error: { message: 'Slow down.' } })); });
        const busy = await markest(['site', 'download', ID, '--out', join(dir, 'b.zip'), '--json'], { sleep });
        assert.equal(busy.code, 5);
        assert.deepEqual(JSON.parse(busy.stdout), { error: { code: 'rate_limited', message: 'Too many requests: Slow down.' }, status: 429, retry_after: 2 });
        assert.match(busy.stderr, /It is safe to run the same command again in 2 s\.\n$/);

        site.answerOnce((one) => one.path === '/mcp', (req) => { req.socket.destroy(); });
        const lost = await markest(['site', 'download', ID, '--out', join(dir, 'c.zip'), '--json'], { sleep });
        assert.equal(lost.code, 5);
        assert.equal(JSON.parse(lost.stdout).error.code, 'network');
        assert.deepEqual((await readdir(dir)).sort(), ['a.zip']);
    });
});
