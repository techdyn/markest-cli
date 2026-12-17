/**
 * An import report as a person reads it (cli/import/site-report): the
 * summary, then the issues grouped by category with their files and what to
 * do, what the report asks of its owner, and the command that imports the
 * site as reviewed - quoted for a shell, and never holding a key.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { blocked, isReport, quoted, renderCreated, renderReport, repeatCommand } from '../src/import/site-report.mjs';

const DIGEST = 'ab'.repeat(32);
const report = (more = {}) => ({
    format: 'static', digest: DIGEST, input_digest: 'cd'.repeat(32),
    summary: { pages: 3, files: 12, assets: 8, bytes: 123456, renamed: 2, redirects: 1 },
    issues: [], issues_more: 0, needs_approval: false, needs_acknowledgement: false, ...more,
});
const issue = (code, category, files, more = {}) => ({ code, category, files, files_more: 0, count: files.length, action: 'Do ' + code + '.', ...more });

test('a report is an object with a digest and a list of issues', () => {
    assert.equal(isReport(report()), true);
    for (const not of [null, undefined, 'x', [], { digest: DIGEST }, { issues: [] }, { digest: 5, issues: [] }, { digest: DIGEST, issues: {} }, { digest: '', issues: [] }]) assert.equal(isReport(not), false, JSON.stringify(not));
});

test('a report with nothing to approve says its summary and that it is ready', () => {
    assert.equal(renderReport(report()),
        'Format: static\n'
        + 'Pages: 3  Files: 12  Assets: 8  Bytes: 123456  Renamed: 2  Redirects: 1\n'
        + '\n'
        + 'Nothing needs your approval: it can be imported as it is.\n');
});

test('issues are grouped by category, the worst first, each with its count, what to do and its files', () => {
    const text = renderReport(report({
        needs_approval: true,
        issues: [
            issue('needs_manual_changes', 'supported_with_adaptation', ['about.html', 'contact.html'], { count: 5, files_more: 3 }),
            issue('unsupported_runtime', 'unsupported_runtime', ['js/app.js']),
            issue('renamed', 'supported', ['My Page.html']),
            issue('missing', 'missing_asset', ['img/gone.png']),
            issue('inline_script', 'supported_with_adaptation', ['index.html']),
            issue('odd', 'a_new_category', ['x.html']),
        ],
        issues_more: 2,
    }));
    assert.equal(text,
        'Format: static\n'
        + 'Pages: 3  Files: 12  Assets: 8  Bytes: 123456  Renamed: 2  Redirects: 1\n'
        + '\n'
        + 'Will not work as it is (unsupported_runtime)\n'
        + '  unsupported_runtime (1): Do unsupported_runtime.\n'
        + '    js/app.js\n'
        + '\n'
        + 'Missing files (missing_asset)\n'
        + '  missing (1): Do missing.\n'
        + '    img/gone.png\n'
        + '\n'
        + 'Imported with changes (supported_with_adaptation)\n'
        + '  needs_manual_changes (5): Do needs_manual_changes.\n'
        + '    about.html\n'
        + '    contact.html\n'
        + '    ... and 3 more\n'
        + '  inline_script (1): Do inline_script.\n'
        + '    index.html\n'
        + '\n'
        + 'Imported as it is (supported)\n'
        + '  renamed (1): Do renamed.\n'
        + '    My Page.html\n'
        + '\n'
        + 'a_new_category\n'
        + '  odd (1): Do odd.\n'
        + '    x.html\n'
        + '\n'
        + '... and 2 more issues\n'
        + '\n'
        + 'It needs your approval before it is imported. Review digest: ' + DIGEST + '\n');
});

test('a package that cannot be imported says so, whatever is approved; one that may hold secrets asks for more', () => {
    const bad = report({ needs_approval: true, issues: [issue('validation_error', 'invalid_package', [], { count: 1 }), issue('renamed', 'supported', ['a'])] });
    assert.equal(blocked(bad), true);
    assert.equal(blocked(report({ issues: [issue('renamed', 'supported', ['a'])] })), false);
    assert.equal(blocked(report()), false);
    const text = renderReport(bad);
    assert.ok(text.startsWith('Format: static\nPages: 3  Files: 12  Assets: 8  Bytes: 123456  Renamed: 2  Redirects: 1\n\nCannot be imported (invalid_package)\n  validation_error (1): Do validation_error.\n\nImported as it is (supported)\n'));
    assert.ok(text.endsWith('\nIt cannot be imported as it is, whatever is approved.\n'));
    assert.ok(!text.includes('Review digest'), 'nothing to approve');
    const secret = renderReport(report({ needs_approval: true, needs_acknowledgement: true, issues: [issue('secret', 'sensitive_dependency', ['config.js'])] }));
    assert.ok(secret.includes('\nMay hold a secret (sensitive_dependency)\n  secret (1): Do secret.\n    config.js\n'));
    assert.ok(secret.endsWith('\nIt needs your approval before it is imported. Review digest: ' + DIGEST + '\nIt may hold secrets: importing it also needs --acknowledge-sensitive.\n'));
    const onlyAck = renderReport(report({ needs_acknowledgement: true }));
    assert.ok(onlyAck.endsWith('\nIt may hold secrets: importing it also needs --acknowledge-sensitive.\n'));
    assert.ok(!onlyAck.includes('Nothing needs your approval'));
});

test('a report that says less than it should is still read, and nothing in it reaches a terminal raw', () => {
    assert.equal(renderReport({ digest: DIGEST, issues: [] }), 'Format: unknown\nPages: 0  Files: 0  Assets: 0  Bytes: 0  Renamed: 0  Redirects: 0\n\nNothing needs your approval: it can be imported as it is.\n');
    const text = renderReport(report({
        format: 'sta\u001btic', needs_approval: true,
        issues: [{ code: 'co\u0007de', category: 'cat\u001b[0m', files: ['fi\u001ble\nname', 7], action: 'Line one\nline two' }, { code: 'bare', category: 'supported' }],
    }));
    assert.ok(!/[\u0000-\u0009\u000b-\u001f]/.test(text), 'no control character but the line ends');
    assert.ok(text.includes('Format: static\n'));
    assert.ok(text.includes('cat[0m\n  code (2): Line one line two\n    file name\n    7\n'), text);
    assert.ok(text.includes('Imported as it is (supported)\n  bare (1)\n'), 'an issue with no action and no files');
});

test('an argument is quoted for a shell only when it needs it', () => {
    assert.equal(quoted('./dist'), './dist');
    assert.equal(quoted('site-1_a.b/c:d=e@f%g+h,i'), 'site-1_a.b/c:d=e@f%g+h,i');
    assert.equal(quoted('My Site'), "'My Site'");
    assert.equal(quoted("it's"), "'it'\\''s'");
    assert.equal(quoted(''), "''");
    assert.equal(quoted('$(rm -rf)'), "'$(rm -rf)'");
    assert.equal(quoted('a;b'), "'a;b'");
    assert.equal(quoted('~'), "'~'");
    assert.equal(quoted('-x'), '-x');
});

test('the command that imports the site as reviewed says everything that was asked, and never a key', () => {
    assert.equal(repeatCommand({ path: './dist', name: 'My Site', slug: 'my-site', digest: DIGEST }),
        "markest site import ./dist --name 'My Site' --slug my-site --accept " + DIGEST);
    assert.equal(
        repeatCommand({ path: '/tmp/a b.zip', name: 'N', slug: 's', workspace: '01ARZ3NDEKTSV4RRFFQ69G5FAV', format: 'static', sourceLabel: 'From Hugo', licence: 'CC BY 4.0', acknowledge: true, digest: DIGEST, url: 'http://127.0.0.1:8000', idempotencyKey: 'secret-key-1' }),
        "markest site import '/tmp/a b.zip' --name N --slug s --workspace 01ARZ3NDEKTSV4RRFFQ69G5FAV --format static --source-label 'From Hugo' --licence 'CC BY 4.0' --accept " + DIGEST + ' --acknowledge-sensitive --url http://127.0.0.1:8000',
    );
    assert.ok(!repeatCommand({ path: 'x', name: 'N', slug: 's', digest: DIGEST, idempotencyKey: 'secret-key-1' }).includes('secret-key-1'));
    assert.equal(repeatCommand({ path: 'x', name: 'N', slug: 's', digest: DIGEST, format: null, workspace: null, sourceLabel: null, licence: null, acknowledge: false, url: null }), 'markest site import x --name N --slug s --accept ' + DIGEST);
});

test('a site that was made is said with its name, its id, its preview, and that only a person publishes it', () => {
    const body = { site: { id: '01ARZ3NDEKTSV4RRFFQ69G5FAV', name: 'My Site', hostname: 'my-site-x1.pages.marke.st', workspace: null }, import: { id: '01BX5ZZKBKACTAV9WEVGEMMVRZ' }, preview_url: 'https://marke.st/app/sites/01ARZ3NDEKTSV4RRFFQ69G5FAV/preview', replayed: false, report: report() };
    assert.equal(renderCreated(body),
        'Imported "My Site" as a private draft.\n'
        + 'Site: 01ARZ3NDEKTSV4RRFFQ69G5FAV\n'
        + 'Preview: https://marke.st/app/sites/01ARZ3NDEKTSV4RRFFQ69G5FAV/preview\n'
        + '\n'
        + 'Nothing is published. Publishing is done by a person in Markest: open the\n'
        + 'site there and review it, or ask for a review link to give them with\n'
        + '  markest call markest_publish_site \'{"site_id":"01ARZ3NDEKTSV4RRFFQ69G5FAV","build_id":"<build>"}\'\n'
        + '(markest call markest_preview_site makes a build and says its id.)\n');
    const again = renderCreated({ ...body, replayed: true });
    assert.ok(again.startsWith('This import was made before: the same draft, "My Site", and nothing new.\nSite: 01ARZ3NDEKTSV4RRFFQ69G5FAV\n'));
    const bare = renderCreated({ site: { id: 'ID\u001b', name: 'N\u0007' } });
    assert.ok(bare.startsWith('Imported "N" as a private draft.\nSite: ID\n\nNothing is published.'), 'no preview said when none was given, and nothing raw');
});
