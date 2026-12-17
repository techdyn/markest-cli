/**
 * What `markest site` is asked (cli/commands/site): which of check, import
 * and download, what it names, and only the flags that belong to it - with
 * an idempotency key never said back, even when it is refused.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { command, FLAGS, HELP, parse } from '../src/commands/site.mjs';
import { run } from './support/cli-harness.mjs';

const DIGEST = 'AB'.repeat(32);
const ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';

test('a check names one folder or zip, and may say its format', () => {
    assert.deepEqual(parse({}, ['check', './dist']), { action: 'check', path: './dist', format: null, urlGiven: null });
    assert.deepEqual(parse({ format: 'auto' }, ['check', 'site.zip']), { action: 'check', path: 'site.zip', format: null, urlGiven: null }, 'the site\'s own default is not said to it');
    assert.deepEqual(parse({ format: 'static', url: 'http://127.0.0.1:1' }, ['check', 'x']), { action: 'check', path: 'x', format: 'static', urlGiven: 'http://127.0.0.1:1' });
    assert.equal(parse({ format: 'markest-site' }, ['check', 'x']).format, 'markest-site');
    assert.deepEqual(parse({ format: 'zip' }, ['check', 'x']), { usageError: '--format is one of auto, static, markest-site' });
    assert.deepEqual(parse({}, ['check']), { usageError: 'Name the folder or zip: markest site check <folder|zip>' });
    assert.deepEqual(parse({}, ['check', 'a', 'b', 'c']), { usageError: 'One at a time; also given: b c' });
});

test('an import needs a name and a slug, and reads everything else it may be told', () => {
    assert.deepEqual(parse({ name: ' My Site ', slug: ' my-site ' }, ['import', './dist']), {
        action: 'import', path: './dist', format: null, urlGiven: null, name: 'My Site', slug: 'my-site', workspace: null, accept: null, acknowledge: false,
        sourceLabel: null, licence: null, idempotencyKey: null,
    });
    assert.deepEqual(parse({ name: 'N', slug: 's', workspace: ' ' + ID + ' ', accept: DIGEST, 'acknowledge-sensitive': true, 'source-label': ' Hugo ', licence: ' MIT ', 'idempotency-key': 'k-1', format: 'static', url: 'https://x.test' }, ['import', 'a.zip']), {
        action: 'import', path: 'a.zip', format: 'static', urlGiven: 'https://x.test', name: 'N', slug: 's', workspace: ID, accept: DIGEST.toLowerCase(), acknowledge: true,
        sourceLabel: 'Hugo', licence: 'MIT', idempotencyKey: 'k-1',
    });
    const needs = { usageError: 'An import needs --name and --slug: markest site import <folder|zip> --name <name> --slug <slug>' };
    assert.deepEqual(parse({ slug: 's' }, ['import', 'x']), needs);
    assert.deepEqual(parse({ name: 'N' }, ['import', 'x']), needs);
    assert.deepEqual(parse({ name: '  ', slug: 's' }, ['import', 'x']), needs);
    assert.deepEqual(parse({ name: 'N', slug: ' ' }, ['import', 'x']), needs);
    assert.deepEqual(parse({ name: 'N', slug: 's' }, ['import']), { usageError: 'Name the folder or zip: markest site import <folder|zip>' });
    assert.deepEqual(parse({ name: 'N', slug: 's', workspace: ' ' }, ['import', 'x']), { usageError: '--workspace takes a workspace\'s id' });
    assert.deepEqual(parse({ name: 'N', slug: 's', format: 'tar' }, ['import', 'x']), { usageError: '--format is one of auto, static, markest-site' });
});

test('a digest to accept is 64 hexadecimal characters, and labels are 1 to 200 characters', () => {
    const base = { name: 'N', slug: 's' };
    const wrong = { usageError: '--accept takes the digest a report printed: 64 hexadecimal characters' };
    for (const accept of ['', 'abc', 'g'.repeat(64), 'a'.repeat(63), 'a'.repeat(65), ' ' + 'a'.repeat(64)]) assert.deepEqual(parse({ ...base, accept }, ['import', 'x']), wrong, accept);
    assert.equal(parse({ ...base, accept: 'a'.repeat(64) }, ['import', 'x']).accept, 'a'.repeat(64));
    for (const flag of ['source-label', 'licence']) {
        assert.deepEqual(parse({ ...base, [flag]: 'x'.repeat(201) }, ['import', 'x']), { usageError: '--' + flag + ' is 1 to 200 characters' });
        assert.deepEqual(parse({ ...base, [flag]: '  ' }, ['import', 'x']), { usageError: '--' + flag + ' is 1 to 200 characters' });
        assert.equal(parse({ ...base, [flag]: 'x'.repeat(200) }, ['import', 'x']).usageError, undefined);
        assert.equal(parse({ ...base, [flag]: 'é'.repeat(200) }, ['import', 'x']).usageError, undefined, 'counted in characters');
        assert.equal(parse({ ...base, [flag]: '😀'.repeat(200) }, ['import', 'x']).usageError, undefined, 'not in code units');
    }
});

test('an idempotency key is 1 to 200 visible characters, and a refused one is never said back', () => {
    const base = { name: 'N', slug: 's' };
    for (const key of ['', 'has space', 'tab\there', 'x'.repeat(201), 'café', 'line\nbreak', '\u007f']) {
        const asked = parse({ ...base, 'idempotency-key': key }, ['import', 'x']);
        assert.deepEqual(asked, { usageError: '--idempotency-key is 1 to 200 characters, with no spaces' }, JSON.stringify(key));
    }
    assert.equal(parse({ ...base, 'idempotency-key': 'x'.repeat(200) }, ['import', 'x']).idempotencyKey, 'x'.repeat(200));
    assert.equal(parse({ ...base, 'idempotency-key': '!~' }, ['import', 'x']).idempotencyKey, '!~');
});

test('a download names one site by its id, and may say which version, where to and whether to write over', () => {
    assert.deepEqual(parse({}, ['download', ID.toLowerCase()]), { action: 'download', siteId: ID, live: false, out: null, force: false });
    assert.deepEqual(parse({ live: true, out: 'site.zip', force: true }, ['download', ID]), { action: 'download', siteId: ID, live: true, out: 'site.zip', force: true });
    assert.deepEqual(parse({}, ['download']), { usageError: 'Name the site: markest site download <site-id>' });
    for (const not of ['my-site', ID + 'X', ID.slice(1), 'I'.repeat(26), 'https://marke.st/app/sites/' + ID]) assert.deepEqual(parse({}, ['download', not]), { usageError: '"' + not + '" is not a site\'s id' });
    assert.deepEqual(parse({ out: '' }, ['download', ID]), { usageError: '--out names a file' });
    assert.deepEqual(parse({}, ['download', ID, 'more']), { usageError: 'One at a time; also given: more' });
});

test('a flag that belongs to another form is refused, and so is no form at all', () => {
    const say = 'Say what to do: markest site check <folder|zip>  |  markest site import <folder|zip> --name <name> --slug <slug>  |  markest site download <site-id>';
    assert.deepEqual(parse({}, []), { usageError: say });
    assert.deepEqual(parse({}, ['publish', 'x']), { usageError: say });
    assert.deepEqual(parse({}, ['constructor', 'x']), { usageError: say }, 'only a form of its own');
    assert.deepEqual(parse({ name: 'N' }, ['check', 'x']), { usageError: '--name does not belong to markest site check' });
    assert.deepEqual(parse({ live: true, name: 'N', slug: 's' }, ['import', 'x']), { usageError: '--live does not belong to markest site import' });
    assert.deepEqual(parse({ format: 'static' }, ['download', ID]), { usageError: '--format does not belong to markest site download' });
    for (const [action, flags] of Object.entries({ check: ['format'], import: ['format', 'name', 'slug', 'workspace', 'accept', 'acknowledge-sensitive', 'source-label', 'licence', 'idempotency-key'], download: ['live', 'out', 'force'] })) {
        for (const flag of Object.keys(FLAGS)) {
            const asked = parse({ [flag]: FLAGS[flag].type === 'boolean' ? true : flag === 'accept' ? DIGEST : flag === 'format' ? 'static' : 'v' }, [action, action === 'download' ? ID : 'x']);
            const stray = '--' + flag + ' does not belong to markest site ' + action;
            if (flags.includes(flag)) assert.notEqual(asked.usageError, stray, action + ' takes --' + flag);
            else assert.deepEqual(asked, { usageError: stray }, action + ' takes no --' + flag);
        }
    }
});

test('the command is whole: it always needs a credential, and its help names every form, flag and exit code', () => {
    assert.equal(command.name, 'site');
    assert.equal(command.needsKey(), true);
    assert.equal(command.help, HELP);
    assert.equal(command.flags, FLAGS);
    for (const flag of Object.keys(FLAGS)) assert.ok(HELP.includes('--' + flag), flag);
    for (const form of ['markest site check', 'markest site import', 'markest site download']) assert.ok(HELP.includes(form), form);
    for (const code of ['0 done', '1 failed', '2 asked wrongly', '3 the report needs your', '4 refused as it stands', '5 the site is']) assert.ok(HELP.includes(code), code);
    assert.ok(/published by a person/.test(HELP));
    assert.deepEqual(Object.entries(FLAGS).filter(([, flag]) => flag.type === 'boolean').map(([name]) => name), ['acknowledge-sensitive', 'live', 'force']);
});

test('from the command line: asked wrongly is exit 2 and nothing is sent; with no credential it says how to sign in', async () => {
    const wrong = await run(['site', 'import', './nowhere', '--name', 'N', '--idempotency-key', 'my secret key']);
    assert.equal(wrong.code, 2);
    assert.ok(!wrong.stderr.includes('my secret key') && !wrong.stdout.includes('my secret key'));
    const none = await run(['site', 'check', './nowhere'], {});
    assert.equal(none.code, 2);
    assert.match(none.stderr, /Sign in with markest login/);
    const unknown = await run(['site', 'check', './nowhere', '--nonsense']);
    assert.equal(unknown.code, 2);
    const missing = await run(['site', 'check', './no-such-folder-here']);
    assert.equal(missing.code, 2);
    assert.equal(missing.stderr, 'markest: ./no-such-folder-here is not a folder or a zip file.\n');
    assert.equal(missing.stdout, '');
    const help = await run(['help', 'site']);
    assert.equal(help.code, 0);
    assert.equal(help.stdout, HELP);
});
