/**
 * @module cli/import/site-download-file
 * @description A downloaded file written where it was asked for, and nowhere
 *              else. A file already there is left alone unless `force`; a
 *              link, a folder or anything else that is no plain file is
 *              never written over or through, forced or not. Without `force`
 *              the file is made only if nothing is there at that moment; with
 *              it, the bytes are written beside the file and moved into its
 *              place, so the old file is whole until the new one is.
 *
 * @input A path; the bytes; `{ force }`
 * @output Nothing; a Refused with a code - `exists`, `not_a_file`, `no_folder`
 * @dependencies node:fs/promises, cli/core/command-kit
 */

import { lstat, rename, rm, writeFile } from 'node:fs/promises';
import { Refused } from '../core/command-kit.mjs';

function refusal(code, message) {
    const error = new Refused(message);
    error.code = code;
    return error;
}

const exists = (path) => refusal('exists', path + ' is already there: --force writes over it.');

/** Why nothing may be written at a path as things stand, or null. */
export async function targetRefusal(path, { force = false } = {}) {
    let there;
    try {
        there = await lstat(path);
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
    if (there.isSymbolicLink() || !there.isFile()) return refusal('not_a_file', path + ' is not a file that can be written over.');
    return force ? null : exists(path);
}

export async function writeDownload(path, bytes, { force = false } = {}) {
    const refused = await targetRefusal(path, { force });
    if (refused) throw refused;
    // Stryker disable next-line StringLiteral: equivalent - any name beside it serves, moved into place
    const target = force ? path + '.' + process.pid + '.tmp' : path;
    try {
        // Made only if nothing is there: a file that appeared since it was looked for is not written over
        await writeFile(target, bytes, { flag: 'wx' });
    } catch (error) {
        if (error.code === 'EEXIST') throw exists(target);
        if (error.code === 'ENOENT') throw refusal('no_folder', 'The folder ' + path + ' would be written in is not there.');
        throw error;
    }
    if (!force) return;
    try {
        await rename(target, path);
    } catch (error) {
        await rm(target, { force: true });
        throw error;
    }
}
