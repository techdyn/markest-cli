/**
 * @module cli/import/site-input
 * @description What `markest site check` and `markest site import` send: a
 *              folder as one zip of its files (cli/import/site-zip), or a
 *              zip as it is. A folder is read without what is never sent:
 *              hidden files and folders - `.git/`, `.env` and every `.env.*`
 *              among them - dependency trees (`node_modules/`), whatever its
 *              `.markestignore` names, and links, which are never followed, so
 *              nothing from outside the folder is ever read. Only plain files
 *              are read, each looked at again just before it is. Paths use
 *              `/`, in NFC. More files or bytes than a site is imported from
 *              are refused before anything is sent, a folder before it is
 *              read through, a zip by its directory alone.
 *
 * @input A path to a folder or a zip; `{ maxFiles, maxBytes, maxZipBytes }`
 * @output `{ kind, zip, files, bytes, leftOut }`, `{ refusal: { code, message }, leftOut }` or `{ usageError }`
 * @dependencies node:fs/promises, node:path, cli/import/site-zip, cli/publish/ignore-rules
 */

import { lstat, readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { compileIgnore, readIgnoreLines } from '../publish/ignore-rules.mjs';
import { zipOf, zipSummary, ZipNameError } from './site-zip.mjs';

/** The most files a site is imported from, and the most bytes they may be. */
export const MAX_FILES = 600;
export const MAX_BYTES = 50000000;
/** The largest zip the site takes as a request. */
export const MAX_ZIP_BYTES = 60000000;

const megabytes = (bytes) => Math.floor(bytes / 1000000);

/** Why a folder or a zip is past what a site is imported from, or null. */
function overLimit(what, files, bytes, { maxFiles, maxBytes }) {
    if (files > maxFiles) return { code: 'too_many_files', message: 'The ' + what + ' holds more than ' + maxFiles + ' files, the most a site is imported from.' };
    if (bytes > maxBytes) return { code: 'too_large', message: 'The ' + what + ' holds more than ' + megabytes(maxBytes) + ' MB, the most a site is imported from.' };
    return null;
}

async function readFolder(root, limits) {
    const ignore = compileIgnore(await readIgnoreLines(root));
    const files = [];
    const leftOut = [];
    let bytes = 0;
    let refusal = null;

    const leave = (path, reason) => leftOut.push({ path, reason });

    async function walk(absolute, relative) {
        let dirents;
        try {
            dirents = await readdir(absolute, { withFileTypes: true });
        } catch {
            leave(relative + '/', 'unreadable');
            return;
        }
        // In code point order, whatever order the file system lists them in
        // Stryker disable next-line EqualityOperator: equivalent - two names in one folder are never equal
        dirents.sort((a, b) => (a.name < b.name ? -1 : 1));
        for (const dirent of dirents) {
            if (refusal) return;
            const path = (relative === '' ? dirent.name : relative + '/' + dirent.name).normalize('NFC');
            const onDisk = join(absolute, dirent.name);
            if (dirent.isSymbolicLink()) { leave(path, 'symlink'); continue; }
            if (dirent.isDirectory()) {
                if (dirent.name.startsWith('.')) { leave(path + '/', 'hidden'); continue; }
                if (dirent.name.toLowerCase() === 'node_modules') { leave(path + '/', 'dependencies'); continue; }
                if (ignore.ignores(path, true)) { leave(path + '/', 'ignored'); continue; }
                await walk(onDisk, path);
                continue;
            }
            // Stryker disable next-line ConditionalExpression,BlockStatement,StringLiteral: platform - only a Linux or macOS folder holds a pipe or a socket, and a test cannot make one everywhere
            if (!dirent.isFile()) { leave(path, 'special'); continue; }
            if (dirent.name.startsWith('.')) { leave(path, 'hidden'); continue; }
            if (ignore.ignores(path, false)) { leave(path, 'ignored'); continue; }
            await take(onDisk, path);
        }
    }

    async function take(onDisk, path) {
        let info;
        try {
            info = await lstat(onDisk);
        } catch {
            leave(path, 'unreadable');
            return;
        }
        // Swapped for a link, or something else, since the folder was listed
        if (!info.isFile()) { leave(path, 'special'); return; }
        // Counted by what the folder says before a byte is read, so a folder far past the limit is not read through
        refusal = overLimit('folder', files.length + 1, bytes + info.size, limits);
        if (refusal) return;
        let content;
        try {
            content = await readFile(onDisk);
        } catch {
            leave(path, 'unreadable');
            return;
        }
        bytes += content.length;
        files.push({ name: path, bytes: content });
    }

    await walk(root, '');
    leftOut.sort((a, b) => (a.path < b.path ? -1 : 1));
    // A file that grew while it was read
    refusal ??= overLimit('folder', files.length, bytes, limits);
    if (!refusal && files.length === 0) refusal = { code: 'validation_error', message: 'The folder holds no files to import.' };
    if (refusal) return { refusal, leftOut };
    try {
        return { kind: 'folder', zip: zipOf(files), files: files.length, bytes, leftOut };
    } catch (error) {
        if (!(error instanceof ZipNameError)) throw error;
        return { refusal: { code: 'invalid_path', message: error.message }, leftOut };
    }
}

async function readZip(path, limits) {
    const zip = await readFile(path);
    const summary = zipSummary(zip);
    if (summary === null) return { usageError: path + ' is not a zip file this command can read.' };
    let refusal = zip.length > limits.maxZipBytes ? { code: 'too_large', message: 'The zip is larger than ' + megabytes(limits.maxZipBytes) + ' MB, the most the site takes.' } : overLimit('zip', summary.files, summary.bytes, limits);
    if (!refusal && summary.files === 0) refusal = { code: 'validation_error', message: 'The zip holds no files to import.' };
    if (refusal) return { refusal, leftOut: [] };
    return { kind: 'zip', zip, files: summary.files, bytes: summary.bytes, leftOut: [] };
}

/** The folder or the zip at a path, as what is sent; or why nothing is. */
export async function readSiteInput(path, { maxFiles = MAX_FILES, maxBytes = MAX_BYTES, maxZipBytes = MAX_ZIP_BYTES } = {}) {
    // The path itself may be a link to the folder: what it names is what was asked for
    const info = await stat(path).catch(() => null);
    const limits = { maxFiles, maxBytes, maxZipBytes };
    if (info?.isDirectory()) return readFolder(path, limits);
    if (info?.isFile()) return readZip(path, limits);
    return { usageError: path + ' is not a folder or a zip file.' };
}
