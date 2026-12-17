/**
 * `markest site check` against a stand-in for the site (cli/import/
 * site-import): the folder sent as a zip in the request's body, the report
 * printed for a person or as one JSON object, nothing made, and each way it
 * can be refused coming out as its own exit code.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFakeMarkest } from './support/fake-markest.mjs';
import { fakeReport } from './support/fake-imports.mjs';
import { against, KEY, makeFolder } from './support/cli-harness.mjs';
import { readSiteInput } from '../src/import/site-input.mjs';
import { renderReport } from '../src/import/site-report.mjs';

const SITE = { 'index.html': '<h1>Home</h1>', 'about/index.html': '<p>About</p>', 'css/site.css': 'body{}', '.env': 'KEY=1', 'node_modules/x/y.js': 'x' };
const imports = (site) => site.requests.filter((one) => one.path === '/api/v2/sites/imports');
const issue = (code, category, files) => ({ code, category, files, files_more: 0, count: files.length, action: 'Do ' + code + '.' });

async function withSite(options, body) {
    const site = await startFakeMarkest(options);
    try {
        await body(site, against(site));
    } finally {
        await site.close();
    }
}

test('a folder is sent as its zip, in the body, with the credential in a header and never in the address', async () => {
    await withSite({}, async (site, markest) => {
        const folder = await makeFolder(SITE);
        const out = await markest(['site', 'check', folder]);
        assert.equal(out.code, 0, out.stderr);
        assert.equal(out.stdout, renderReport(fakeReport()) + 'Nothing was made.\n');
        assert.equal(out.stderr, 'Left out (2): .env, node_modules/\n');
        const [sent] = imports(site);
        assert.equal(imports(site).length, 1);
        assert.equal(sent.method, 'POST');
        assert.deepEqual(sent.query, { check_only: '1' });
        assert.equal(sent.headers.authorization, 'Bearer ' + KEY);
        assert.equal(sent.headers['content-type'], 'application/zip');
        assert.equal(sent.headers['idempotency-key'], undefined, 'a check makes nothing, so it carries no key');
        assert.ok(sent.bytes.equals((await readSiteInput(folder)).zip), 'the zip itself, not base64 of it');
        for (const one of site.requests) assert.ok(!JSON.stringify([one.path, one.query]).includes(KEY), 'the key is in no address');
        assert.equal(site.imports.made.length, 0);
    });
});

test('with --json a check prints one object: the report, and what was left out', async () => {
    await withSite({ report: fakeReport({ needs_approval: true, issues: [issue('needs_manual_changes', 'supported_with_adaptation', ['about.html'])] }) }, async (site, markest) => {
        const out = await markest(['site', 'check', await makeFolder(SITE), '--json', '--format', 'static']);
        assert.equal(out.code, 0);
        assert.equal(out.stderr, '', 'nothing but the object');
        assert.equal(out.stdout.trim().split('\n').length, 1);
        assert.deepEqual(JSON.parse(out.stdout), { report: site.imports.report, left_out: [{ path: '.env', reason: 'hidden' }, { path: 'node_modules/', reason: 'dependencies' }] });
        assert.deepEqual(imports(site)[0].query, { check_only: '1', format: 'static' });
    });
});

test('a report that needs approval is still a check that worked; one that cannot be imported at all is exit 4', async () => {
    await withSite({ report: fakeReport({ needs_approval: true, issues: [issue('unsupported_runtime', 'unsupported_runtime', ['js/app.js'])] }) }, async (site, markest) => {
        const folder = await makeFolder({ 'index.html': 'x' });
        const out = await markest(['site', 'check', folder]);
        assert.equal(out.code, 0);
        assert.match(out.stdout, /Will not work as it is \(unsupported_runtime\)\n  unsupported_runtime \(1\): Do unsupported_runtime\.\n    js\/app\.js\n/);
        assert.match(out.stdout, /It needs your approval before it is imported\. Review digest: (a1){32}\nNothing was made\.\n$/);
        assert.equal(out.stderr, '', 'nothing was left out, so nothing is said of it');
        site.imports.report = fakeReport({ needs_approval: true, issues: [issue('validation_error', 'invalid_package', ['site.json'])] });
        const bad = await markest(['site', 'check', folder]);
        assert.equal(bad.code, 4);
        assert.match(bad.stdout, /It cannot be imported as it is, whatever is approved\.\nNothing was made\.\n$/);
        const json = await markest(['site', 'check', folder, '--json']);
        assert.equal(json.code, 4);
        assert.equal(JSON.parse(json.stdout).report.issues[0].category, 'invalid_package');
    });
});

test('a zip is sent as it is', async () => {
    await withSite({}, async (site, markest) => {
        const { zip } = await readSiteInput(await makeFolder({ 'index.html': 'x' }));
        const path = join(await mkdtemp(join(tmpdir(), 'markest-zip-')), 'site.zip');
        await writeFile(path, zip);
        const out = await markest(['site', 'check', path, '--json']);
        assert.equal(out.code, 0);
        assert.deepEqual(JSON.parse(out.stdout).left_out, []);
        assert.ok(imports(site)[0].bytes.equals(zip));
    });
});

test('a folder past the limits is refused with exit 4 before anything is sent; what is no folder or zip is exit 2', async () => {
    await withSite({}, async (site, markest) => {
        const many = await makeFolder({ ...Object.fromEntries(Array.from({ length: 601 }, (_, n) => ['p' + n + '.html', ''])), '.env': 'x' });
        const out = await markest(['site', 'check', many]);
        assert.equal(out.code, 4);
        assert.equal(out.stdout, '');
        assert.equal(out.stderr, 'markest: The folder holds more than 600 files, the most a site is imported from. (too_many_files)\n');
        const json = await markest(['site', 'check', many, '--json']);
        assert.equal(json.code, 4);
        assert.deepEqual(JSON.parse(json.stdout), { error: { code: 'too_many_files', message: 'The folder holds more than 600 files, the most a site is imported from.' }, status: null, left_out: [{ path: '.env', reason: 'hidden' }] });
        const html = join(await makeFolder({ 'page.html': '<html>' }), 'page.html');
        const not = await markest(['site', 'check', html, '--json']);
        assert.equal(not.code, 2);
        assert.equal(not.stdout, '');
        assert.equal(not.stderr, 'markest: ' + html + ' is not a zip file this command can read.\n');
        assert.equal(imports(site).length, 0, 'nothing was sent');
    });
});

test('more than ten paths left out are counted, not all named', async () => {
    await withSite({}, async (site, markest) => {
        const folder = await makeFolder({ 'index.html': 'x', ...Object.fromEntries(Array.from({ length: 12 }, (_, n) => ['.h' + String(n).padStart(2, '0'), ''])) });
        const out = await markest(['site', 'check', folder]);
        assert.equal(out.stderr, 'Left out (12): .h00, .h01, .h02, .h03, .h04, .h05, .h06, .h07, .h08, .h09, and 2 more\n');
        const ten = await makeFolder({ 'index.html': 'x', ...Object.fromEntries(Array.from({ length: 10 }, (_, n) => ['.h' + n, ''])) });
        assert.equal((await markest(['site', 'check', ten])).stderr, 'Left out (10): .h0, .h1, .h2, .h3, .h4, .h5, .h6, .h7, .h8, .h9\n');
    });
});

test('every refusal of the site\'s comes out as its exit code, with its code in --json', async () => {
    await withSite({}, async (site, markest) => {
        const folder = await makeFolder({ 'index.html': 'x' });
        const cases = [
            [400, 'malformed_archive', 4], [401, 'unauthenticated', 4], [403, 'permission', 4], [403, 'disabled', 4], [404, 'not_found', 4], [413, 'too_large', 4],
            [422, 'unsupported_asset', 4], [409, 'conflict', 4], [429, 'rate_limited', 5], [429, 'quota', 5], [503, 'busy', 5], [500, 'broken', 1],
        ];
        for (const [status, code, exit] of cases) {
            const answer = (req, res) => { res.writeHead(status, { 'Content-Type': 'application/json', ...(exit === 5 ? { 'Retry-After': '12' } : {}) }); res.end(JSON.stringify({ error: { code, message: 'Said ' + code + '.' } })); };
            site.answerOnce((one) => one.path === '/api/v2/sites/imports', answer);
            const out = await markest(['site', 'check', folder, '--json']);
            assert.equal(out.code, exit, code);
            assert.deepEqual(JSON.parse(out.stdout), { error: { code, message: exit === 5 ? (status === 429 ? 'Too many requests: ' : 'The site is unavailable for now: ') + 'Said ' + code + '.' : 'Said ' + code + '.' }, status, ...(exit === 5 ? { retry_after: 12 } : {}), left_out: [] }, code);
            site.answerOnce((one) => one.path === '/api/v2/sites/imports', answer);
            const said = await markest(['site', 'check', folder]);
            assert.equal(said.code, exit);
            assert.equal(said.stdout, '');
            assert.ok(said.stderr.includes('Said ' + code + '. (' + code + ')\n'), said.stderr);
            assert.equal(said.stderr.includes('It is safe to run the same command again in 12 s.'), exit === 5, code);
        }
    });
});

test('a busy site is not waited for: one request, and exit 5 at once', async () => {
    await withSite({}, async (site, markest) => {
        const waits = [];
        site.answerOnce((one) => one.path === '/api/v2/sites/imports', (req, res) => { res.writeHead(503, { 'Retry-After': '3' }); res.end('{}'); });
        const out = await markest(['site', 'check', await makeFolder({ 'index.html': 'x' })], { sleep: async (ms) => { waits.push(ms); } });
        assert.equal(out.code, 5);
        assert.deepEqual(waits, []);
        assert.equal(imports(site).length, 1);
    });
});

test('a check is safe to repeat, so a lost connection is tried again; one that stays lost is exit 5', async () => {
    await withSite({}, async (site, markest) => {
        const folder = await makeFolder({ 'index.html': 'x' });
        const waits = [];
        const sleep = async (ms) => { waits.push(ms); };
        site.answerOnce((one) => one.path === '/api/v2/sites/imports', (req) => { req.socket.destroy(); });
        const out = await markest(['site', 'check', folder], { sleep });
        assert.equal(out.code, 0);
        assert.deepEqual(waits, [1000]);
        for (let n = 0; n < 3; n++) site.answerOnce((one) => one.path === '/api/v2/sites/imports', (req) => { req.socket.destroy(); });
        const lost = await markest(['site', 'check', folder, '--json'], { sleep });
        assert.equal(lost.code, 5);
        const said = JSON.parse(lost.stdout);
        assert.equal(said.error.code, 'network');
        assert.equal(said.status, null);
        assert.match(lost.stderr, /^markest: The connection to the site was lost: .* \(network\)\nIt is safe to run the same command again later\.\n$/);
    });
});

test('a refusal that carries a report shows it to a person; an answer with no report is a failure', async () => {
    await withSite({}, async (site, markest) => {
        const folder = await makeFolder({ 'index.html': 'x' });
        const report = fakeReport({ needs_approval: true, issues: [issue('malformed_archive', 'invalid_package', [])] });
        const refuse = (req, res) => { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { code: 'malformed_archive', message: 'Not a site.' }, report })); };
        site.answerOnce((one) => one.path === '/api/v2/sites/imports', refuse);
        const out = await markest(['site', 'check', folder]);
        assert.equal(out.code, 4);
        assert.equal(out.stdout, '');
        assert.equal(out.stderr, renderReport(report) + '\nmarkest: Not a site. (malformed_archive)\n');
        site.answerOnce((one) => one.path === '/api/v2/sites/imports', refuse);
        const json = await markest(['site', 'check', folder, '--json']);
        assert.deepEqual(JSON.parse(json.stdout), { error: { code: 'malformed_archive', message: 'Not a site.' }, status: 400, report, left_out: [] });
        assert.equal(json.stderr, 'markest: Not a site. (malformed_archive)\n');
        for (const body of ['{}', '{"report":{"digest":"x"}}', 'not json']) {
            site.answerOnce((one) => one.path === '/api/v2/sites/imports', (req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(body); });
            const odd = await markest(['site', 'check', folder, '--json']);
            assert.equal(odd.code, 1, body);
            assert.deepEqual(JSON.parse(odd.stdout), { error: { code: 'unreadable', message: 'The site gave no answer this command can read.' }, status: null, left_out: [] });
        }
    });
});
