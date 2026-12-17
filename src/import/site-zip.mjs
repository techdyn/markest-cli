/**
 * @module cli/import/site-zip
 * @description A set of files as one zip, the same bytes every time: entries
 *              in the order of their names' bytes, each stored as it is - not
 *              compressed - with its CRC-32, the time fixed at 1980-01-01, and
 *              no owner, mode or other mark of the machine it was made on. So
 *              a folder sent again is the zip sent before, and what the site
 *              approved is what it is asked to make. A name is a path with
 *              forward slashes that stays inside the folder it is opened
 *              into, and is given once. A zip from elsewhere is summed up from
 *              its directory alone - how many files, how many bytes - without
 *              opening one. Pure.
 *
 * @input `[{ name, bytes }]`; a zip's bytes
 * @output The zip as a Buffer; `{ files, bytes }` or null; ZipNameError
 * @dependencies node:zlib
 */

import { crc32 } from 'node:zlib';

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const LOCAL_BYTES = 30;
const CENTRAL_BYTES = 46;
const END_BYTES = 22;
/** The most a plain zip says in sixteen bits: a name's bytes, a comment's. As a count of entries it means a zip64. */
const MAX_16 = 0xffff;
const MAX_ENTRIES = MAX_16 - 1;
/** The size a zip64 entry says in place of its own. */
const MAX_32 = 0xffffffff;
/** 1980-01-01, as a zip writes a day: year from 1980, month, day. */
const DAY = (0 << 9) | (1 << 5) | 1;
/** Stored entries need version 1.0 to read; made as by version 2.0 on MS-DOS, which has no modes. */
const NEEDS = 10;
const MADE_BY = 20;
/** The name is UTF-8 (general purpose bit 11), said only of a name that is not ASCII. */
const UTF8 = 0x0800;

/** A name a zip may not carry. */
export class ZipNameError extends Error {
    constructor(message, path) {
        super(message);
        this.name = 'ZipNameError';
        this.path = path;
    }
}

/** Why a name is no path of a file inside the folder, or null. */
function refusalOf(name) {
    if (typeof name !== 'string' || name === '') return 'A file with no name cannot go into a zip.';
    if (name.includes('\\') || name.includes('\u0000')) return 'A file\'s name in a zip has no backslash and no null character: ' + JSON.stringify(name);
    // An empty part is a leading, trailing or doubled slash
    if (name.split('/').some((part) => part === '' || part === '.' || part === '..')) return 'A file\'s name in a zip is a path inside the folder: ' + JSON.stringify(name);
    if (Buffer.byteLength(name) > MAX_16) return 'A file\'s name is too long for a zip.';
    return null;
}

/** The files as one zip. */
export function zipOf(files) {
    if (files.length > MAX_ENTRIES) throw new Error('There are too many files for a zip: at most ' + MAX_ENTRIES + '.');
    const seen = new Set();
    const entries = files.map((file) => {
        const refusal = refusalOf(file.name);
        if (refusal) throw new ZipNameError(refusal, file.name);
        if (seen.has(file.name)) throw new ZipNameError('A file is named twice: ' + JSON.stringify(file.name), file.name);
        seen.add(file.name);
        return { name: Buffer.from(file.name, 'utf8'), bytes: file.bytes };
    });
    entries.sort((a, b) => Buffer.compare(a.name, b.name));

    const parts = [];
    const directory = [];
    let offset = 0;
    for (const { name, bytes } of entries) {
        const flags = name.some((byte) => byte > 0x7f) ? UTF8 : 0;
        const sum = crc32(bytes);
        const local = Buffer.alloc(LOCAL_BYTES);
        local.writeUInt32LE(LOCAL, 0);
        local.writeUInt16LE(NEEDS, 4);
        local.writeUInt16LE(flags, 6);
        // Method 0 (stored) and time 0 (midnight) at 8 and 10 are the zeros the header was made of
        local.writeUInt16LE(DAY, 12);
        local.writeUInt32LE(sum, 14);
        local.writeUInt32LE(bytes.length, 18);
        local.writeUInt32LE(bytes.length, 22);
        local.writeUInt16LE(name.length, 26);
        parts.push(local, name, bytes);

        const central = Buffer.alloc(CENTRAL_BYTES);
        central.writeUInt32LE(CENTRAL, 0);
        central.writeUInt16LE(MADE_BY, 4);
        central.writeUInt16LE(NEEDS, 6);
        central.writeUInt16LE(flags, 8);
        central.writeUInt16LE(DAY, 14);
        central.writeUInt32LE(sum, 16);
        central.writeUInt32LE(bytes.length, 20);
        central.writeUInt32LE(bytes.length, 24);
        central.writeUInt16LE(name.length, 28);
        // No extra field, comment, disk or attributes: zeros. Where its local header starts
        central.writeUInt32LE(offset, 42);
        directory.push(central, name);
        offset += LOCAL_BYTES + name.length + bytes.length;
    }

    const size = directory.reduce((sum, part) => sum + part.length, 0);
    const end = Buffer.alloc(END_BYTES);
    end.writeUInt32LE(END, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(size, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...parts, ...directory, end]);
}

/** Where a zip's end record starts: looked for from the back, as far as its comment can reach. */
function endOf(zip) {
    const last = zip.length - END_BYTES;
    for (let at = last; at >= 0 && at >= last - MAX_16; at--) {
        if (zip.readUInt32LE(at) === END) return at;
    }
    return -1;
}

/**
 * How many files a zip holds and how many bytes they are once taken out, read
 * from its directory; null for what is no zip, or one this cannot follow (a
 * zip64, a directory that does not hold together). Folders are not files.
 */
export function zipSummary(zip) {
    const end = endOf(zip);
    if (end === -1) return null;
    const count = zip.readUInt16LE(end + 10);
    const size = zip.readUInt32LE(end + 12);
    let at = zip.readUInt32LE(end + 16);
    if (count === MAX_16 || at + size > end) return null;
    let files = 0;
    let bytes = 0;
    for (let n = 0; n < count; n++) {
        if (at + CENTRAL_BYTES > end || zip.readUInt32LE(at) !== CENTRAL) return null;
        const length = zip.readUInt32LE(at + 24);
        const name = zip.readUInt16LE(at + 28);
        const next = at + CENTRAL_BYTES + name + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
        if (length === MAX_32 || next > end) return null;
        // An entry whose name ends in a slash is a folder
        if (name === 0 || zip[at + CENTRAL_BYTES + name - 1] !== 0x2f) {
            files++;
            bytes += length;
        }
        at = next;
    }
    return { files, bytes };
}
