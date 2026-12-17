/**
 * `markest site import` against a stand-in for the site (cli/import/
 * site-import): a site with nothing to approve made at once; one that needs
 * approval shown with the command that imports it as reviewed, exit 3; the
 * reviewed digest sent with the same bytes; a review gone stale shown again;
 * the same request made twice answered with the same draft; and the
 * idempotency key in a header, never printed.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { startFakeMarkest } from './support/fake-markest.mjs';
import { fakeReport } from './support/fake-imports.mjs';
import { against, KEY, makeFolder } from './support/cli-harness.mjs';
import { readSiteInput } from '../src/import/site-input.mjs';
import { defaultKey } from '../src/import/site-run.mjs';
import { renderCreated, renderReport } from '../src/import/site-report.mjs';

const SITE = { 'index.html': '<h1>Home</h1>', 'css/site.css': 'body{}', '.env': 'KEY=1' };
const DIGEST = 'a1'.repeat(32);
const OTHER = 'c3'.repeat(32);
const WORKSPACE = '01BX5ZZKBKACTAV9WEVGEMMVRZ';
const imports = (site) => site.requests.filter((one) => one.path === '/api/v2/sites/imports');
const issue = (code, category, files) => ({ code, category, files, files_more: 0, count: files.length, action: 'Do ' + code + '.' });
const needsApproval = (more = {}) => fakeReport({ needs_approval: true, issues: [issue('needs_manual_changes', 'supported_with_adaptation', ['about.html'])], ...more });

async function withSite(options, body) {
    const site = await startFakeMarkest(options);
    try {
        await body(site, against(site));
    } finally {
        await site.close();
    }
}

test('a site with nothing to approve is checked, then made: a private draft, its preview, and nothing published', async () => {
    await withSite({}, async (site, markest) => {
        const folder = await makeFolder(SITE);
        const out = await markest(['site', 'import', folder, '--name', 'My Site', '--slug', 'my-site']);
        assert.equal(out.code, 0, out.stderr);
        const [check, create] = imports(site);
        assert.equal(imports(site).length, 2);
        assert.deepEqual(check.query, { check_only: '1' });
        assert.deepEqual(create.query, { name: 'My Site', slug: 'my-site' }, 'nothing was approved, so no digest is sent');
        assert.ok(create.bytes.equals(check.bytes), 'the same bytes both times');
        assert.equal(create.headers['content-type'], 'application/zip');
        assert.equal(create.headers.authorization, 'Bearer ' + KEY);
        const made = site.imports.made[0];
        assert.equal(out.stdout, renderCreated(made));
        assert.match(out.stdout, /^Imported "My Site" as a private draft\.\nSite: [0-9A-Z]{26}\nPreview: http:\/\/127\.0\.0\.1:\d+\/app\/sites\/[0-9A-Z]{26}\/preview\n\nNothing is published\. Publishing is done by a person in Markest/);
        assert.equal(out.stderr, 'Left out (1): .env\n');
    });
});

test('the key a create carries is made from the bytes, the name, the slug and the workspace, and is never printed', async () => {
    await withSite({}, async (site, markest) => {
        const folder = await makeFolder(SITE);
        const { zip } = await readSiteInput(folder);
        const key = defaultKey({ zip, name: 'N', slug: 's', workspace: null });
        assert.match(key, /^[0-9a-f]{64}$/);
        assert.equal(defaultKey({ zip, name: 'N', slug: 's' }), key);
        assert.equal(defaultKey({ zip: Buffer.from(zip), name: 'N', slug: 's', workspace: null }), key, 'the same bytes are the same key');
        for (const other of [{ zip: Buffer.concat([zip, Buffer.from([0])]), name: 'N', slug: 's' }, { zip, name: 'M', slug: 's' }, { zip, name: 'N', slug: 't' }, { zip, name: 'N', slug: 's', workspace: WORKSPACE }, { zip, name: 'Ns', slug: '' }]) {
            assert.notEqual(defaultKey(other), key);
        }
        const outs = [];
        outs.push(await markest(['site', 'import', folder, '--name', 'N', '--slug', 's']));
        assert.equal(imports(site).at(-1).headers['idempotency-key'], key);
        outs.push(await markest(['site', 'import', folder, '--name', 'N', '--slug', 's', '--workspace', WORKSPACE, '--json']));
        assert.equal(imports(site).at(-1).headers['idempotency-key'], defaultKey({ zip, name: 'N', slug: 's', workspace: WORKSPACE }));
        outs.push(await markest(['site', 'import', folder, '--name', 'O', '--slug', 'o', '--idempotency-key', 'my-own-key-123', '--json']));
        assert.equal(imports(site).at(-1).headers['idempotency-key'], 'my-own-key-123', 'a key given is the key sent');
        assert.equal(imports(site).filter((one) => one.query.check_only === '1').every((one) => one.headers['idempotency-key'] === undefined), true);
        for (const out of outs) {
            assert.equal(out.code, 0);
            for (const secret of [key, defaultKey({ zip, name: 'N', slug: 's', workspace: WORKSPACE }), 'my-own-key-123', KEY]) assert.ok(!(out.stdout + out.stderr).includes(secret), 'no key is printed');
        }
        for (const one of site.requests) assert.ok(!JSON.stringify([one.path, one.query]).includes(KEY) && !JSON.stringify(one.query).includes('my-own-key-123'), 'and none is in an address');
    });
});

test('everything asked goes to the site as it was asked, and --json prints what the site answered', async () => {
    await withSite({ report: needsApproval({ needs_acknowledgement: true }) }, async (site, markest) => {
        const folder = await makeFolder(SITE);
        const out = await markest(['site', 'import', folder, '--name', 'My Site', '--slug', 'my-site', '--workspace', WORKSPACE, '--accept', DIGEST.toUpperCase(), '--acknowledge-sensitive', '--source-label', 'Made with Hugo', '--licence', 'CC BY 4.0', '--format', 'static', '--json']);
        assert.equal(out.code, 0, out.stderr);
        assert.equal(imports(site).length, 1, 'with --accept nothing is checked first');
        assert.deepEqual(imports(site)[0].query, { name: 'My Site', slug: 'my-site', workspace: WORKSPACE, format: 'static', approved_digest: DIGEST, acknowledge_sensitive: '1', source_label: 'Made with Hugo', licence: 'CC BY 4.0' });
        const { query, key, input, ...body } = site.imports.made[0];
        assert.deepEqual(JSON.parse(out.stdout), { ...body, left_out: [{ path: '.env', reason: 'hidden' }] });
        assert.equal(JSON.parse(out.stdout).replayed, false);
        assert.equal(out.stdout.trim().split('\n').length, 1);
        assert.equal(out.stderr, '');
    });
});

test('a report that needs approval is shown with the command that imports it as reviewed: exit 3, nothing made', async () => {
    await withSite({ report: needsApproval() }, async (site, markest) => {
        const folder = await makeFolder(SITE);
        const out = await markest(['site', 'import', folder, '--name', 'My Site', '--slug', 'my-site', '--source-label', 'Hugo', '--idempotency-key', 'never-shown']);
        assert.equal(out.code, 3);
        const command = 'markest site import ' + folder + " --name 'My Site' --slug my-site --source-label Hugo --accept " + DIGEST + ' --url ' + site.url;
        assert.equal(out.stdout, command + '\n', 'stdout is the command alone');
        assert.equal(out.stderr, 'Left out (1): .env\n' + renderReport(site.imports.report) + '\nNothing was made. To import it as reviewed, run:\n');
        assert.ok(!(out.stdout + out.stderr).includes('never-shown'));
        assert.equal(imports(site).length, 1, 'only the check was asked');
        assert.equal(site.imports.made.length, 0);

        const json = await markest(['site', 'import', folder, '--name', 'My Site', '--slug', 'my-site', '--source-label', 'Hugo', '--json']);
        assert.equal(json.code, 3);
        assert.deepEqual(JSON.parse(json.stdout), { status: 'needs_approval', report: site.imports.report, accept: DIGEST, acknowledge_sensitive: false, command, left_out: [{ path: '.env', reason: 'hidden' }] });
        assert.equal(json.stderr, '');

        // The command it printed, run: the site is made
        const accepted = await markest(['site', 'import', folder, '--name', 'My Site', '--slug', 'my-site', '--source-label', 'Hugo', '--accept', DIGEST]);
        assert.equal(accepted.code, 0);
        assert.equal(site.imports.made.length, 1);
        assert.equal(imports(site).at(-1).query.approved_digest, DIGEST);
    });
});

test('a report that asks for an acknowledgement waits for it, and the command it prints gives it', async () => {
    await withSite({ report: fakeReport({ needs_acknowledgement: true, issues: [issue('secret', 'sensitive_dependency', ['config.js'])] }) }, async (site, markest) => {
        const folder = await makeFolder({ 'index.html': 'x' });
        const out = await markest(['site', 'import', folder, '--name', 'N', '--slug', 's', '--json']);
        assert.equal(out.code, 3);
        const said = JSON.parse(out.stdout);
        assert.equal(said.acknowledge_sensitive, true);
        assert.equal(said.command, 'markest site import ' + folder + ' --name N --slug s --accept ' + DIGEST + ' --acknowledge-sensitive --url ' + site.url);
        assert.equal(site.imports.made.length, 0);
        // Acknowledged, and nothing else to approve: it is made at once
        const given = await markest(['site', 'import', folder, '--name', 'N', '--slug', 's', '--acknowledge-sensitive']);
        assert.equal(given.code, 0, given.stderr);
        assert.equal(imports(site).at(-1).query.acknowledge_sensitive, '1');
        assert.equal(imports(site).at(-1).query.approved_digest, undefined);
        // Both asked for: the acknowledgement alone is not the approval
        site.imports.report = needsApproval({ needs_acknowledgement: true });
        const both = await markest(['site', 'import', folder, '--name', 'N2', '--slug', 's2', '--acknowledge-sensitive']);
        assert.equal(both.code, 3);
        assert.match(both.stdout, / --accept (a1){32} --acknowledge-sensitive /);
    });
});

test('a package that cannot be imported is refused, exit 4, with no command to accept it', async () => {
    await withSite({ report: fakeReport({ needs_approval: true, issues: [issue('validation_error', 'invalid_package', ['site.json'])] }) }, async (site, markest) => {
        const folder = await makeFolder({ 'index.html': 'x' });
        const out = await markest(['site', 'import', folder, '--name', 'N', '--slug', 's']);
        assert.equal(out.code, 4);
        assert.equal(out.stdout, '');
        assert.equal(out.stderr, renderReport(site.imports.report) + '\nmarkest: This cannot be imported as it is. Nothing was made. (invalid_package)\n');
        assert.ok(!out.stderr.includes('--accept'));
        const json = await markest(['site', 'import', folder, '--name', 'N', '--slug', 's', '--json']);
        assert.equal(json.code, 4);
        assert.deepEqual(JSON.parse(json.stdout), { error: { code: 'invalid_package', message: 'This cannot be imported as it is. Nothing was made.' }, status: null, report: site.imports.report, left_out: [] });
        assert.equal(site.imports.made.length, 0);
        assert.equal(imports(site).length, 2, 'only checks');
    });
});

test('a review gone stale comes back as the report to review now: exit 3, and the new digest to accept', async () => {
    await withSite({ report: needsApproval() }, async (site, markest) => {
        const folder = await makeFolder(SITE);
        const out = await markest(['site', 'import', folder, '--name', 'N', '--slug', 's', '--accept', OTHER]);
        assert.equal(out.code, 3);
        assert.equal(out.stdout, 'markest site import ' + folder + ' --name N --slug s --accept ' + DIGEST + ' --url ' + site.url + '\n');
        assert.equal(out.stderr, 'Left out (1): .env\nmarkest: The report is not the one that was approved. (stale_review)\nThe report is now:\n\n' + renderReport(site.imports.report) + '\nNothing was made. To import it as reviewed, run:\n');
        assert.equal(site.imports.made.length, 0);
        assert.equal(imports(site).length, 1);
        assert.equal(imports(site)[0].query.approved_digest, OTHER);

        const json = await markest(['site', 'import', folder, '--name', 'N', '--slug', 's', '--accept', OTHER, '--json']);
        assert.equal(json.code, 3);
        assert.deepEqual(JSON.parse(json.stdout), {
            error: { code: 'stale_review', message: 'The report is not the one that was approved.' }, status: 409, report: site.imports.report,
            accept: DIGEST, acknowledge_sensitive: false, command: 'markest site import ' + folder + ' --name N --slug s --accept ' + DIGEST + ' --url ' + site.url, left_out: [{ path: '.env', reason: 'hidden' }],
        });
        assert.equal(json.stderr, 'markest: The report is not the one that was approved. (stale_review)\n');
    });
});

test('a stale review that carries no report is said as it is, exit 3', async () => {
    await withSite({}, async (site, markest) => {
        site.answerOnce((one) => one.path === '/api/v2/sites/imports', (req, res) => { res.writeHead(409, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { code: 'stale_review', message: 'Stale.' } })); });
        const out = await markest(['site', 'import', await makeFolder({ 'index.html': 'x' }), '--name', 'N', '--slug', 's', '--accept', OTHER, '--json']);
        assert.equal(out.code, 3);
        assert.deepEqual(JSON.parse(out.stdout), { error: { code: 'stale_review', message: 'Stale.' }, status: 409, left_out: [] });
    });
});

test('the same import made again is the same draft: the site says replayed, and nothing new is made', async () => {
    await withSite({}, async (site, markest) => {
        const folder = await makeFolder(SITE);
        const first = await markest(['site', 'import', folder, '--name', 'N', '--slug', 's', '--json']);
        const again = await markest(['site', 'import', folder, '--name', 'N', '--slug', 's', '--json']);
        assert.equal(again.code, 0);
        assert.equal(JSON.parse(first.stdout).replayed, false);
        assert.equal(JSON.parse(again.stdout).replayed, true);
        assert.equal(JSON.parse(again.stdout).site.id, JSON.parse(first.stdout).site.id);
        assert.equal(site.imports.made.length, 1);
        const said = await markest(['site', 'import', folder, '--name', 'N', '--slug', 's']);
        assert.match(said.stdout, /^This import was made before: the same draft, "N", and nothing new\.\nSite: /);
        // The same key with other files is the site's to refuse
        const other = await markest(['site', 'import', await makeFolder({ 'index.html': 'other' }), '--name', 'N', '--slug', 's', '--idempotency-key', imports(site).at(-1).headers['idempotency-key'], '--json']);
        assert.equal(other.code, 4);
        assert.equal(JSON.parse(other.stdout).error.code, 'conflict');
    });
});

test('every refusal of a create comes out as its exit code, with its code in --json', async () => {
    await withSite({}, async (site, markest) => {
        const folder = await makeFolder({ 'index.html': 'x' });
        const cases = [
            [400, 'validation_error', 4], [400, 'invalid_path', 4], [400, 'unsupported_format', 4], [401, 'unauthenticated', 4], [403, 'permission', 4], [404, 'not_found', 4],
            [409, 'duplicate', 4], [409, 'conflict', 4], [413, 'too_many_files', 4], [413, 'asset_too_large', 4], [422, 'unsupported_runtime', 4], [422, 'needs_manual_changes', 4],
            [429, 'rate_limited', 5], [429, 'quota', 5], [503, 'busy', 5], [500, 'broken', 1],
        ];
        for (const [status, code, exit] of cases) {
            site.answerOnce((one) => one.path === '/api/v2/sites/imports' && one.query.check_only === undefined, (req, res) => {
                res.writeHead(status, { 'Content-Type': 'application/json', ...(exit === 5 ? { 'Retry-After': '40' } : {}) });
                res.end(JSON.stringify({ error: { code, message: 'Said ' + code + '.' } }));
            });
            const out = await markest(['site', 'import', folder, '--name', 'N', '--slug', 's', '--json']);
            assert.equal(out.code, exit, code);
            const said = JSON.parse(out.stdout);
            assert.equal(said.error.code, code);
            assert.equal(said.status, status);
            assert.equal(said.retry_after, exit === 5 ? 40 : undefined);
        }
        assert.equal(site.imports.made.length, 0);
    });
});

test('a create the site answered oddly is a failure, not a site made', async () => {
    await withSite({}, async (site, markest) => {
        site.answerOnce((one) => one.path === '/api/v2/sites/imports' && one.query.check_only === undefined, (req, res) => { res.writeHead(201, { 'Content-Type': 'application/json' }); res.end('{"site":{}}'); });
        const out = await markest(['site', 'import', await makeFolder({ 'index.html': 'x' }), '--name', 'N', '--slug', 's']);
        assert.equal(out.code, 1);
        assert.equal(out.stdout, '');
        assert.equal(out.stderr, 'markest: The site gave no answer this command can read. (unreadable)\n');
    });
});

test('a folder past the limits, and what is no folder or zip, stop an import before anything is sent', async () => {
    await withSite({}, async (site, markest) => {
        const many = await makeFolder(Object.fromEntries(Array.from({ length: 601 }, (_, n) => ['p' + n + '.html', ''])));
        const out = await markest(['site', 'import', many, '--name', 'N', '--slug', 's', '--json']);
        assert.equal(out.code, 4);
        assert.equal(JSON.parse(out.stdout).error.code, 'too_many_files');
        const not = await markest(['site', 'import', many + '/nothing', '--name', 'N', '--slug', 's']);
        assert.equal(not.code, 2);
        assert.equal(imports(site).length, 0);
    });
});
