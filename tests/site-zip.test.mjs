/**
 * The zip a folder is sent as (cli/import/site-zip): the same files are the
 * same bytes whatever order they came in, every entry stored as it is with a
 * fixed time and its CRC-32, names as paths with forward slashes, and nothing
 * taken that could leave the folder it is opened into. Read back here by a
 * reader of this test's own, and summed up from its directory alone.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { zipOf, zipSummary, ZipNameError } from '../src/import/site-zip.mjs';

const bytes = (text) => Buffer.from(text, 'utf8');

/** A zip read entry by entry from its central directory, trusting nothing the writer exports. */
function readZip(zip) {
    const end = zip.length - 22;
    assert.equal(zip.readUInt32LE(end), 0x06054b50, 'the end record is the last 22 bytes');
    assert.equal(zip.readUInt16LE(end + 4), 0, 'one disk');
    assert.equal(zip.readUInt16LE(end + 6), 0);
    const count = zip.readUInt16LE(end + 10);
    assert.equal(zip.readUInt16LE(end + 8), count);
    const size = zip.readUInt32LE(end + 12);
    let at = zip.readUInt32LE(end + 16);
    assert.equal(at + size, end, 'the directory runs up to the end record');
    assert.equal(zip.readUInt16LE(end + 20), 0, 'no comment');
    const entries = [];
    let expectedLocal = 0;
    for (let n = 0; n < count; n++) {
        assert.equal(zip.readUInt32LE(at), 0x02014b50);
        const entry = {
            madeBy: zip.readUInt16LE(at + 4), needs: zip.readUInt16LE(at + 6), flags: zip.readUInt16LE(at + 8), method: zip.readUInt16LE(at + 10),
            time: zip.readUInt16LE(at + 12), date: zip.readUInt16LE(at + 14), crc: zip.readUInt32LE(at + 16), packed: zip.readUInt32LE(at + 20), size: zip.readUInt32LE(at + 24),
            nameLength: zip.readUInt16LE(at + 28), extra: zip.readUInt16LE(at + 30), comment: zip.readUInt16LE(at + 32), disk: zip.readUInt16LE(at + 34),
            internal: zip.readUInt16LE(at + 36), external: zip.readUInt32LE(at + 38), local: zip.readUInt32LE(at + 42),
        };
        entry.name = zip.subarray(at + 46, at + 46 + entry.nameLength).toString('utf8');
        at += 46 + entry.nameLength;
        // The local header says the same, and the bytes follow it
        const local = entry.local;
        assert.equal(local, expectedLocal, 'entries follow one another with nothing between');
        assert.equal(zip.readUInt32LE(local), 0x04034b50);
        assert.deepEqual(
            [zip.readUInt16LE(local + 4), zip.readUInt16LE(local + 6), zip.readUInt16LE(local + 8), zip.readUInt16LE(local + 10), zip.readUInt16LE(local + 12), zip.readUInt32LE(local + 14), zip.readUInt32LE(local + 18), zip.readUInt32LE(local + 22), zip.readUInt16LE(local + 26), zip.readUInt16LE(local + 28)],
            [entry.needs, entry.flags, entry.method, entry.time, entry.date, entry.crc, entry.packed, entry.size, entry.nameLength, 0],
            entry.name + ': the local header says what the directory says',
        );
        assert.equal(zip.subarray(local + 30, local + 30 + entry.nameLength).toString('utf8'), entry.name);
        entry.bytes = zip.subarray(local + 30 + entry.nameLength, local + 30 + entry.nameLength + entry.size);
        expectedLocal = local + 30 + entry.nameLength + entry.size;
        entries.push(entry);
    }
    assert.equal(at, end);
    return entries;
}

const FILES = [
    { name: 'index.html', bytes: bytes('<h1>Hello</h1>\n') },
    { name: 'css/site.css', bytes: bytes('body { margin: 0 }\n') },
    { name: 'img/dot.png', bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff]) },
    { name: 'about/index.html', bytes: bytes('<p>About</p>') },
    { name: 'empty.txt', bytes: Buffer.alloc(0) },
];

test('the same files are the same bytes, in whatever order they are given', () => {
    const one = zipOf(FILES);
    const two = zipOf([...FILES].reverse());
    const three = zipOf([FILES[2], FILES[0], FILES[4], FILES[1], FILES[3]]);
    assert.ok(one.equals(two) && one.equals(three));
    // Pinned, so a change to the writer that changes a byte is seen: a retry must send the bytes it sent before
    assert.equal(createHash('sha256').update(one).digest('hex'), '64e37fe33bb0f6c802de887a1b7bfbc3b817eec28fa18e24db4364107c62568f');
    assert.equal(one.length, FILES.reduce((sum, file) => sum + 30 + 46 + 2 * Buffer.byteLength(file.name) + file.bytes.length, 22), 'headers, names twice, the bytes once, and the end record');
});

test('every entry is stored as it is, with a fixed time, its CRC-32 and its name as a path', () => {
    const entries = readZip(zipOf(FILES));
    assert.deepEqual(entries.map((entry) => entry.name), ['about/index.html', 'css/site.css', 'empty.txt', 'img/dot.png', 'index.html'], 'sorted by name');
    for (const entry of entries) {
        const file = FILES.find((one) => one.name === entry.name);
        assert.ok(entry.bytes.equals(file.bytes), entry.name);
        assert.equal(entry.method, 0, 'stored');
        assert.equal(entry.packed, file.bytes.length);
        assert.equal(entry.size, file.bytes.length);
        assert.equal(entry.crc, crc32(file.bytes));
        assert.equal(entry.date, 0x0021, '1980-01-01');
        assert.equal(entry.time, 0, '00:00:00');
        assert.equal(entry.needs, 10);
        assert.equal(entry.madeBy, 20, 'made as by MS-DOS, so no mode says link');
        assert.equal(entry.flags, 0);
        assert.deepEqual([entry.extra, entry.comment, entry.disk, entry.internal, entry.external], [0, 0, 0, 0, 0]);
    }
    assert.equal(crc32(Buffer.alloc(0)), 0);
    assert.equal(entries.find((entry) => entry.name === 'empty.txt').crc, 0);
});

test('names are ordered by their bytes, and one that is not ASCII says it is UTF-8', () => {
    const entries = readZip(zipOf([{ name: 'é.txt', bytes: bytes('e') }, { name: 'z.txt', bytes: bytes('z') }, { name: 'Z.txt', bytes: bytes('Z') }, { name: 'a/b.txt', bytes: bytes('b') }, { name: 'a-b.txt', bytes: bytes('-') }, { name: 'a.txt', bytes: bytes('a') }]));
    assert.deepEqual(entries.map((entry) => entry.name), ['Z.txt', 'a-b.txt', 'a.txt', 'a/b.txt', 'z.txt', 'é.txt']);
    assert.deepEqual(entries.map((entry) => entry.flags), [0, 0, 0, 0, 0, 0x0800]);
    assert.equal(entries.at(-1).nameLength, 6, 'a name is counted in bytes');
});

test('no files is still a zip, of nothing', () => {
    const empty = zipOf([]);
    assert.equal(empty.length, 22);
    assert.deepEqual(readZip(empty), []);
    assert.deepEqual(zipSummary(empty), { files: 0, bytes: 0 });
});

test('a name that could leave the folder, or is no path of a file, is refused, and so is a name given twice', () => {
    for (const name of ['', '/etc/passwd', '../up.txt', 'a/../b.txt', 'a/./b.txt', 'a//b.txt', 'a/', 'a\\b.txt', 'a\u0000b', '.', '..', 'x/..', 'C:/x.txt'.replace('C:/', '/')]) {
        assert.throws(() => zipOf([{ name, bytes: bytes('x') }]), (error) => error instanceof ZipNameError && error.name === 'ZipNameError' && error.path === name, JSON.stringify(name));
    }
    assert.throws(() => zipOf([{ name: 'a.txt', bytes: bytes('1') }, { name: 'a.txt', bytes: bytes('2') }]), (error) => error instanceof ZipNameError && /twice/.test(error.message) && error.path === 'a.txt');
    assert.throws(() => zipOf([{ name: 'n'.repeat(65536), bytes: bytes('x') }]), ZipNameError);
    assert.equal(readZip(zipOf([{ name: 'n'.repeat(65535), bytes: bytes('x') }])).length, 1, 'the longest name a zip can say');
    // Dots that are part of a name are a name
    assert.deepEqual(readZip(zipOf([{ name: '..a/b..', bytes: bytes('x') }, { name: '.well-known/x', bytes: bytes('y') }])).map((entry) => entry.name), ['..a/b..', '.well-known/x']);
});

test('more entries than a plain zip can count are refused', () => {
    const many = Array.from({ length: 65535 }, (_, n) => ({ name: 'f' + n, bytes: Buffer.alloc(0) }));
    assert.throws(() => zipOf(many), /too many files for a zip: at most 65534\./);
    assert.equal(zipSummary(zipOf(many.slice(0, 65534))).files, 65534);
});

test('a zip is summed up from its directory: its files and their bytes, folders aside', () => {
    assert.deepEqual(zipSummary(zipOf(FILES)), { files: 5, bytes: FILES.reduce((sum, file) => sum + file.bytes.length, 0) });
    // A zip from elsewhere: a comment after the end record, and a folder entry
    const made = zipOf([{ name: 'a.txt', bytes: bytes('abc') }, { name: 'b/c.txt', bytes: bytes('defg') }]);
    const withComment = Buffer.concat([made, bytes('hello')]);
    withComment.writeUInt16LE(5, made.length - 2);
    assert.deepEqual(zipSummary(withComment), { files: 2, bytes: 7 });
    const folder = Buffer.from(zipOf([{ name: 'b/c.txt', bytes: bytes('defg') }, { name: 'bx', bytes: Buffer.alloc(0) }]));
    // Rename the entry "bx" to "b/" in both places: a folder, which is no file
    for (let at = folder.indexOf('bx'); at !== -1; at = folder.indexOf('bx', at + 1)) folder.write('b/', at);
    assert.deepEqual(zipSummary(folder), { files: 1, bytes: 4 });
});

test('what is no zip, or one whose directory cannot be followed, has no summary', () => {
    assert.equal(zipSummary(Buffer.alloc(0)), null);
    assert.equal(zipSummary(bytes('<html>not a zip</html>')), null);
    assert.equal(zipSummary(Buffer.alloc(21)), null);
    const made = zipOf(FILES);
    const end = made.length - 22;
    const broken = (change) => {
        const copy = Buffer.from(made);
        change(copy);
        return zipSummary(copy);
    };
    assert.equal(broken((zip) => zip.writeUInt32LE(0, end)), null, 'no end record');
    assert.equal(broken((zip) => zip.writeUInt32LE(end + 1, end + 16)), null, 'a directory that starts past the end record');
    assert.equal(broken((zip) => zip.writeUInt32LE(zip.readUInt32LE(end + 16) + 1, end + 16)), null, 'a directory that starts where no entry does');
    assert.equal(broken((zip) => zip.writeUInt16LE(6, end + 10)), null, 'more entries said than there are');
    assert.equal(broken((zip) => zip.writeUInt16LE(60000, zip.readUInt32LE(end + 16) + 28)), null, 'a name that runs past the directory');
    assert.equal(broken((zip) => zip.writeUInt16LE(0xffff, end + 10)), null, 'a zip64 count is not followed');
    assert.equal(broken((zip) => zip.writeUInt32LE(0xffffffff, zip.readUInt32LE(end + 16) + 24)), null, 'a zip64 size is not followed');
    // The end record is looked for from the back, within the longest comment a zip can carry
    const far = Buffer.concat([made, Buffer.alloc(65535)]);
    far.writeUInt16LE(65535, end + 20);
    assert.deepEqual(zipSummary(far), { files: 5, bytes: FILES.reduce((sum, file) => sum + file.bytes.length, 0) });
    assert.equal(zipSummary(Buffer.concat([made, Buffer.alloc(65536)])), null, 'further back than a comment reaches is not looked at');
});
