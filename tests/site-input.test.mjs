/**
 * What `markest site` sends (cli/import/site-input): a folder as one zip of
 * the files it holds, the same zip every time, without what is never sent -
 * hidden files and folders, dependency trees, what `.markestignore` names,
 * links, which are never followed - or a zip as it is; and neither when it
 * is past what the site takes, which is said before anything is sent.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAX_BYTES, MAX_FILES, MAX_ZIP_BYTES, readSiteInput } from '../src/import/site-input.mjs';
import { zipOf, zipSummary } from '../src/import/site-zip.mjs';
import { makeFolder } from './support/cli-harness.mjs';

const SITE = {
    'index.html': '<h1>Home</h1>',
    'about/index.html': '<p>About</p>',
    'css/site.css': 'body{}',
    'img/dot.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]),
};

/** The names in a zip this module made, read from its directory. */
function namesIn(zip) {
    const names = [];
    const end = zip.length - 22;
    let at = zip.readUInt32LE(end + 16);
    for (let n = 0; n < zip.readUInt16LE(end + 10); n++) {
        const length = zip.readUInt16LE(at + 28);
        names.push(zip.subarray(at + 46, at + 46 + length).toString('utf8'));
        at += 46 + length;
    }
    return names;
}

test('a folder is one zip of its files, by path, and the same folder is the same bytes', async () => {
    const folder = await makeFolder(SITE);
    const again = await makeFolder(Object.fromEntries(Object.entries(SITE).reverse()));
    const one = await readSiteInput(folder);
    const two = await readSiteInput(again);
    assert.equal(one.kind, 'folder');
    assert.deepEqual(namesIn(one.zip), ['about/index.html', 'css/site.css', 'img/dot.png', 'index.html']);
    assert.ok(one.zip.equals(two.zip), 'made at another time, in another place and another order');
    assert.ok(one.zip.equals(zipOf(Object.entries(SITE).map(([name, content]) => ({ name, bytes: Buffer.from(content) })))), 'each file as its own bytes');
    assert.equal(one.files, 4);
    assert.equal(one.bytes, 13 + 12 + 6 + 6);
    assert.deepEqual(one.leftOut, []);
    assert.equal(one.refusal, undefined);
    assert.equal(one.usageError, undefined);
});

test('hidden files and folders, dependency trees and what .markestignore names are never sent, and each is said', async () => {
    const folder = await makeFolder({
        ...SITE,
        '.env': 'KEY=1', '.env.production': 'KEY=2', 'sub/.env.local': 'KEY=3', '.git/config': '[core]', '.git/objects/ab/cd': 'x', '.markestignore': 'drafts/\n*.psd\n!keep.psd\n',
        'node_modules/pkg/index.js': 'x', 'js/node_modules/pkg/index.js': 'x', '.htaccess': 'deny', 'sub/page.html': 'p',
        'drafts/wip.html': 'wip', 'art/logo.psd': 'psd', 'art/keep.psd': 'kept', 'art/.DS_Store': 'x', 'Node_Modules/x.js': 'dependencies by any case',
    });
    const read = await readSiteInput(folder);
    assert.deepEqual(namesIn(read.zip), ['about/index.html', 'art/keep.psd', 'css/site.css', 'img/dot.png', 'index.html', 'sub/page.html']);
    assert.deepEqual(read.leftOut, [
        { path: '.env', reason: 'hidden' },
        { path: '.env.production', reason: 'hidden' },
        { path: '.git/', reason: 'hidden' },
        { path: '.htaccess', reason: 'hidden' },
        { path: '.markestignore', reason: 'hidden' },
        { path: 'Node_Modules/', reason: 'dependencies' },
        { path: 'art/.DS_Store', reason: 'hidden' },
        { path: 'art/logo.psd', reason: 'ignored' },
        { path: 'drafts/', reason: 'ignored' },
        { path: 'js/node_modules/', reason: 'dependencies' },
        { path: 'node_modules/', reason: 'dependencies' },
        { path: 'sub/.env.local', reason: 'hidden' },
    ]);
    assert.equal(read.files, 6);
});

test('no link is followed, to a file or to a folder, inside the folder or out of it', async (t) => {
    const outside = await makeFolder({ 'secret.txt': 'outside', 'more/deep.txt': 'deep' });
    const folder = await makeFolder({ 'index.html': 'home', 'real/page.html': 'page' });
    try {
        await symlink(join(outside, 'secret.txt'), join(folder, 'linked.txt'));
        await symlink(outside, join(folder, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
        await symlink(join(folder, 'real'), join(folder, 'again'), process.platform === 'win32' ? 'junction' : 'dir');
    } catch (error) {
        t.skip('this machine makes no link: ' + error.code);
        return;
    }
    const read = await readSiteInput(folder);
    assert.deepEqual(namesIn(read.zip), ['index.html', 'real/page.html']);
    assert.deepEqual(read.leftOut, [{ path: 'again', reason: 'symlink' }, { path: 'linked', reason: 'symlink' }, { path: 'linked.txt', reason: 'symlink' }]);
    assert.ok(!read.zip.includes('outside') && !read.zip.includes('deep'));
});

test('a folder that is itself reached through a link is read as the folder it is', async (t) => {
    const folder = await makeFolder({ 'index.html': 'home' });
    const link = join(await mkdtemp(join(tmpdir(), 'markest-link-')), 'site');
    try {
        await symlink(folder, link, process.platform === 'win32' ? 'junction' : 'dir');
    } catch (error) {
        t.skip('this machine makes no link: ' + error.code);
        return;
    }
    assert.deepEqual(namesIn((await readSiteInput(link)).zip), ['index.html']);
});

test('a folder with more files than the site takes, or more bytes, is refused before it is read through', async () => {
    const files = Object.fromEntries(Array.from({ length: 7 }, (_, n) => ['p' + n + '.html', 'x'.repeat(10)]));
    const folder = await makeFolder(files);
    const many = await readSiteInput(folder, { maxFiles: 6 });
    assert.deepEqual(many.refusal, { code: 'too_many_files', message: 'The folder holds more than 6 files, the most a site is imported from.' });
    assert.equal(many.zip, undefined, 'no zip is made of it');
    assert.equal((await readSiteInput(folder, { maxFiles: 7 })).files, 7, 'as many as the limit is within it');
    const large = await readSiteInput(folder, { maxBytes: 69 });
    assert.deepEqual(large.refusal, { code: 'too_large', message: 'The folder holds more than 0 MB, the most a site is imported from.' });
    assert.equal((await readSiteInput(folder, { maxBytes: 70 })).bytes, 70, 'as large as the limit is within it');
    assert.equal(MAX_FILES, 600);
    assert.equal(MAX_BYTES, 50000000);
    assert.equal(MAX_ZIP_BYTES, 60000000);
    const defaults = await readSiteInput(await makeFolder({ ...Object.fromEntries(Array.from({ length: 601 }, (_, n) => ['f' + n + '.txt', ''])) }));
    assert.equal(defaults.refusal.code, 'too_many_files');
    assert.match(defaults.refusal.message, /more than 600 files/);
    assert.match((await readSiteInput(folder, { maxBytes: 49999999 - 49999930 })).refusal.message, /more than 0 MB/);
});

test('what is left out counts toward neither limit, and a folder with nothing to send is refused', async () => {
    const folder = await makeFolder({ 'index.html': 'home', '.env': 'x'.repeat(100), 'node_modules/a.js': 'x'.repeat(100), 'node_modules/b.js': 'y' });
    const read = await readSiteInput(folder, { maxFiles: 1, maxBytes: 4 });
    assert.equal(read.files, 1);
    assert.equal(read.bytes, 4);
    const empty = await readSiteInput(await makeFolder({ '.env': 'x', 'node_modules/a.js': 'x' }));
    assert.deepEqual(empty.refusal, { code: 'validation_error', message: 'The folder holds no files to import.' });
    assert.deepEqual(empty.leftOut, [{ path: '.env', reason: 'hidden' }, { path: 'node_modules/', reason: 'dependencies' }], 'and what was left out is still said');
});

test('a file whose name a zip cannot carry is refused by name', async (t) => {
    if (process.platform === 'win32') {
        t.skip('Windows has no file with a backslash in its name');
        return;
    }
    const folder = await makeFolder({ 'index.html': 'home' });
    await writeFile(join(folder, 'odd\\name.html'), 'x');
    const read = await readSiteInput(folder);
    assert.equal(read.refusal.code, 'invalid_path');
    assert.match(read.refusal.message, /odd\\\\name\.html/);
    assert.equal(read.zip, undefined);
});

test('a path is by its composed form, so a name typed on a Mac is the name typed elsewhere', async () => {
    const folder = await makeFolder({ ['café.html']: 'x' });
    assert.deepEqual(namesIn((await readSiteInput(folder)).zip), ['café.html']);
});

test('a zip is sent as it is, once its directory says it is within what the site takes', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'markest-zip-'));
    const zip = zipOf([{ name: 'index.html', bytes: Buffer.from('home') }, { name: 'a/b.css', bytes: Buffer.from('body{}') }]);
    const path = join(dir, 'site.zip');
    await writeFile(path, zip);
    const read = await readSiteInput(path);
    assert.equal(read.kind, 'zip');
    assert.ok(read.zip.equals(zip));
    assert.deepEqual([read.files, read.bytes], [2, 10]);
    assert.deepEqual(read.leftOut, []);
    assert.deepEqual((await readSiteInput(path, { maxFiles: 1 })).refusal, { code: 'too_many_files', message: 'The zip holds more than 1 files, the most a site is imported from.' });
    assert.equal((await readSiteInput(path, { maxFiles: 2 })).refusal, undefined);
    assert.deepEqual((await readSiteInput(path, { maxBytes: 9 })).refusal, { code: 'too_large', message: 'The zip holds more than 0 MB, the most a site is imported from.' });
    assert.equal((await readSiteInput(path, { maxBytes: 10 })).refusal, undefined);
    assert.deepEqual((await readSiteInput(path, { maxZipBytes: zip.length - 1 })).refusal, { code: 'too_large', message: 'The zip is larger than 0 MB, the most the site takes.' });
    assert.equal((await readSiteInput(path, { maxZipBytes: zip.length })).refusal, undefined);
    const empty = join(dir, 'empty.zip');
    await writeFile(empty, zipOf([]));
    assert.deepEqual((await readSiteInput(empty)).refusal, { code: 'validation_error', message: 'The zip holds no files to import.' });
    assert.equal(zipSummary(zip).files, 2);
});

test('what is neither a folder nor a zip is asked wrongly', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'markest-zip-'));
    await writeFile(join(dir, 'page.html'), '<html>');
    assert.deepEqual(await readSiteInput(join(dir, 'page.html')), { usageError: join(dir, 'page.html') + ' is not a zip file this command can read.' });
    assert.deepEqual(await readSiteInput(join(dir, 'nothing')), { usageError: join(dir, 'nothing') + ' is not a folder or a zip file.' });
    await mkdir(join(dir, 'sub'));
    assert.equal((await readSiteInput(join(dir, 'sub'))).refusal.code, 'validation_error');
});
