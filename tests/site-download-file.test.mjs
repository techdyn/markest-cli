/**
 * A downloaded file written where it was asked for (cli/import/
 * download-file): never over a file already there unless forced, and never
 * over or through a link or a folder, forced or not.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Refused } from '../src/core/command-kit.mjs';
import { targetRefusal, writeDownload } from '../src/import/site-download-file.mjs';

const BYTES = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff]);
const fresh = () => mkdtemp(join(tmpdir(), 'markest-download-'));
const refusedAs = (code, message) => (error) => error instanceof Refused && error.code === code && (message === undefined || error.message === message);

test('a file that is not there is written, as the bytes given', async () => {
    const dir = await fresh();
    const path = join(dir, 'site.zip');
    assert.equal(await targetRefusal(path), null);
    await writeDownload(path, BYTES);
    assert.ok((await readFile(path)).equals(BYTES));
    assert.deepEqual(await readdir(dir), ['site.zip'], 'and nothing else is left beside it');
});

test('a file already there is left alone unless forced, and forced it is replaced whole', async () => {
    const dir = await fresh();
    const path = join(dir, 'site.zip');
    await writeFile(path, 'old');
    assert.ok(refusedAs('exists', path + ' is already there: --force writes over it.')(await targetRefusal(path)));
    assert.ok(refusedAs('exists')(await targetRefusal(path, { force: false })));
    await assert.rejects(writeDownload(path, BYTES), refusedAs('exists', path + ' is already there: --force writes over it.'));
    assert.equal(await readFile(path, 'utf8'), 'old');
    assert.equal(await targetRefusal(path, { force: true }), null);
    await writeDownload(path, BYTES, { force: true });
    assert.ok((await readFile(path)).equals(BYTES));
    assert.deepEqual(await readdir(dir), ['site.zip'], 'the file it was written beside is gone');
});

test('a folder, and a link to anything, are never written over or through, forced or not', async (t) => {
    const dir = await fresh();
    const elsewhere = join(await fresh(), 'target.zip');
    await writeFile(elsewhere, 'theirs');
    await mkdir(join(dir, 'folder'));
    const link = join(dir, 'link.zip');
    const dangling = join(dir, 'dangling.zip');
    try {
        await symlink(elsewhere, link);
        await symlink(join(dir, 'nothing-here'), dangling);
    } catch (error) {
        t.skip('this machine makes no link to a file: ' + error.code);
        return;
    }
    for (const path of [join(dir, 'folder'), link, dangling]) {
        for (const force of [false, true]) {
            assert.ok(refusedAs('not_a_file', path + ' is not a file that can be written over.')(await targetRefusal(path, { force })), path);
            await assert.rejects(writeDownload(path, BYTES, { force }), refusedAs('not_a_file'));
        }
    }
    assert.equal(await readFile(elsewhere, 'utf8'), 'theirs', 'what the link leads to is untouched');
    assert.deepEqual((await readdir(dir)).sort(), ['dangling.zip', 'folder', 'link.zip']);
});

test('a folder that is not there is said, and nothing is made', async () => {
    const dir = await fresh();
    const path = join(dir, 'no-such-folder', 'site.zip');
    for (const force of [false, true]) await assert.rejects(writeDownload(path, BYTES, { force }), refusedAs('no_folder', 'The folder ' + path + ' would be written in is not there.'));
    assert.deepEqual(await readdir(dir), []);
});

test('anything else that goes wrong is not dressed up as a refusal', async () => {
    const dir = await fresh();
    const file = join(dir, 'plain');
    await writeFile(file, 'x');
    // A path through a file is no path: the system's own error
    await assert.rejects(targetRefusal(join(file, 'site.zip')), (error) => !(error instanceof Refused) && error.code === 'ENOTDIR');
    await assert.rejects(writeDownload(join(file, 'site.zip'), BYTES), (error) => !(error instanceof Refused) && error.code === 'ENOTDIR');
});

test('a file that appears while the download is on its way is not written over', async () => {
    const dir = await fresh();
    const path = join(dir, 'site.zip');
    // The file beside it that a forced write would use is already there: refused, and the file itself untouched
    await writeFile(path, 'old');
    await writeFile(path + '.' + process.pid + '.tmp', 'someone else');
    await assert.rejects(writeDownload(path, BYTES, { force: true }), refusedAs('exists'));
    assert.equal(await readFile(path, 'utf8'), 'old');
    assert.equal(await readFile(path + '.' + process.pid + '.tmp', 'utf8'), 'someone else');
});
