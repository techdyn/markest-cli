/**
 * The masker that keeps a secret's value out of what a command prints
 * (cli/core/mask-stream), tested directly at the edges where a value could
 * slip through: which forms are hidden and in what order, a value cut between
 * chunks at any point, a longer value that begins where a shorter one ends, a
 * surrogate pair or a UTF-8 character cut in two, and what is still held when
 * the stream ends.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createMasker, MASK, maskStream, maskText, MIN_LINE, MIN_VALUE, patternsFor } from '../src/core/mask-stream.mjs';

/** A masker and what it wrote, piece by piece. */
function masker(patterns) {
    const written = [];
    return { written, ...createMasker(patterns, (text) => written.push(text)) };
}

/** A stream read to its end through maskStream: the pieces written. */
async function streamed(patterns, chunks, { encoding } = {}) {
    const written = [];
    const stream = new PassThrough(encoding ? { encoding } : {});
    const done = maskStream(stream, patterns, (text) => written.push(text));
    for (const chunk of chunks) {
        stream.write(chunk);
        await new Promise((resolve) => setImmediate(resolve));
    }
    stream.end();
    await done;
    return written;
}

test('the mask and the least lengths are what the help says', () => {
    assert.equal(MASK, '[secret]');
    assert.equal(MIN_VALUE, 4);
    assert.equal(MIN_LINE, 8);
});

test('a value of 4 characters is hidden with its base64 form; one of 3 is not, and its place is said', () => {
    assert.deepEqual(patternsFor(['abc', 'abcd', 'xy', '']), { patterns: ['YWJjZA==', 'abcd'], short: [0, 2, 3] });
    assert.deepEqual(patternsFor([]), { patterns: [], short: [] });
    // A value that is not text is hidden as it would be printed
    assert.deepEqual(patternsFor([123456]).patterns, ['MTIzNDU2', '123456']);
});

test('the base64 form is of the value\'s UTF-8 bytes, and the URL-encoded form is beside it', () => {
    assert.deepEqual(patternsFor(['pässwörd']).patterns, ['p%C3%A4ssw%C3%B6rd', 'cMOkc3N3w7ZyZA==', 'pässwörd']);
    assert.equal(maskText('a cMOkc3N3w7ZyZA== b p%C3%A4ssw%C3%B6rd c pässwörd d', patternsFor(['pässwörd']).patterns), 'a [secret] b [secret] c [secret] d');
});

test('the patterns are longest first, and those of one length in one order however the values were given', () => {
    const expected = ['Y2NjYw==', 'YWFhYQ==', 'YmJiYg==', 'aaaa', 'bbbb', 'cccc'];
    for (const values of [['aaaa', 'bbbb', 'cccc'], ['cccc', 'bbbb', 'aaaa'], ['bbbb', 'cccc', 'aaaa'], ['bbbb', 'aaaa', 'cccc'], ['cccc', 'aaaa', 'bbbb'], ['aaaa', 'cccc', 'bbbb']]) {
        assert.deepEqual(patternsFor(values).patterns, expected, values.join(' '));
    }
    // Longest first, whichever was given first
    assert.deepEqual(patternsFor(['key-1', 'key-1-and-more']).patterns, ['a2V5LTEtYW5kLW1vcmU=', 'key-1-and-more', 'a2V5LTE=', 'key-1']);
    assert.deepEqual(patternsFor(['key-1-and-more', 'key-1']).patterns, ['a2V5LTEtYW5kLW1vcmU=', 'key-1-and-more', 'a2V5LTE=', 'key-1']);
});

test('a multi-line value adds each line of 8 or more characters, whether its lines end LF or CRLF', () => {
    for (const ending of ['\n', '\r\n']) {
        const value = 'line-one' + ending + 'seven77' + ending + 'line-three-long' + ending;
        const { patterns, short } = patternsFor([value]);
        assert.deepEqual(short, []);
        assert.deepEqual(new Set(patterns), new Set([value, Buffer.from(value).toString('base64'), encodeURIComponent(value), 'line-one', 'line-three-long']), JSON.stringify(ending));
        assert.equal(patterns.length, 5);
        // Each line alone, whatever line ending the command prints it with
        assert.equal(maskText('a line-one b\r\nseven77\r\nline-three-long\nline-one', patterns), 'a [secret] b\r\nseven77\r\n[secret]\n[secret]');
    }
    // Mixed endings in one value
    const mixed = patternsFor(['first-line\r\nsecond-line\nthird-line']).patterns;
    assert.deepEqual(new Set(mixed.filter((one) => /^[a-z-]+$/.test(one))), new Set(['first-line', 'second-line', 'third-line']));
    // A line of 7 is not hidden alone, one of 8 is
    assert.deepEqual(patternsFor(['1234567\n12345678']).patterns.filter((one) => /^\d+$/.test(one)), ['12345678']);
    // A value of one line is hidden once, as itself
    assert.deepEqual(patternsFor(['single-line-value']).patterns, ['c2luZ2xlLWxpbmUtdmFsdWU=', 'single-line-value']);
});

test('maskText hides every occurrence, the longest pattern where two begin at one place, and reads no pattern as an expression', () => {
    const { patterns } = patternsFor(['key-1', 'key-1-and-more']);
    assert.equal(maskText('key-1-and-more key-1 key-1-and key-1key-1', patterns), '[secret] [secret] [secret]-and [secret][secret]');
    assert.equal(maskText('', patterns), '');
    assert.equal(maskText('nothing to hide', []), 'nothing to hide');
    assert.equal(maskText('a.c+ abc+ a.c+', ['a.c+']), '[secret] abc+ [secret]');
    assert.equal(maskText('^$ [x] {1} a|b \\d', ['^$', '[x]', '{1}', 'a|b', '\\d']), '[secret] [secret] [secret] [secret] [secret]');
});

test('createMasker writes nothing while what it holds could still begin a value, then all but the hold', () => {
    const one = masker(['abcde']);
    one.push('abcd');
    assert.deepEqual(one.written, [], 'four characters could be the start of the value');
    one.push('');
    assert.deepEqual(one.written, []);
    one.push('x');
    assert.deepEqual(one.written, ['a'], 'one character is past the hold');
    one.end();
    assert.deepEqual(one.written, ['a', 'bcdx']);

    const two = masker(['abcde']);
    two.push('abcde' + 'x'.repeat(20));
    assert.deepEqual(two.written, ['[secret]' + 'x'.repeat(16)], 'everything before the last four characters is written at once');
    two.end();
    assert.deepEqual(two.written, ['[secret]' + 'x'.repeat(16), 'xxxx']);

    const three = masker(['abcde']);
    three.push('one abcde two abcde three');
    three.end();
    assert.deepEqual(three.written, ['one [secret] two [secret] t', 'hree']);
});

test('createMasker never writes an empty piece, and the end writes what is held once', () => {
    const none = masker(['abcde']);
    none.end();
    assert.deepEqual(none.written, []);

    const whole = masker(['abcde']);
    whole.push('xxabcde');
    assert.deepEqual(whole.written, ['xx[secret]'], 'a value that runs past the cut is whole in the buffer and is taken');
    whole.end();
    assert.deepEqual(whole.written, ['xx[secret]'], 'nothing is left for the end');
    whole.end();
    assert.deepEqual(whole.written, ['xx[secret]']);

    const twice = masker(['abcde']);
    twice.push('tail');
    twice.end();
    twice.end();
    assert.deepEqual(twice.written, ['tail'], 'what was held is written once');
    twice.push('more text');
    twice.end();
    assert.deepEqual(twice.written, ['tail', 'more ', 'text'], 'and is not written again with what comes after');
});

test('a value still held when the stream ends is masked in the last piece', () => {
    const held = masker(['abcdefgh']);
    held.push('abcdefgh');
    held.end();
    assert.deepEqual(held.written, ['[secret]']);

    const tail = masker(['abcdefgh', 'abcd']);
    tail.push('xy abcd');
    assert.deepEqual(tail.written, []);
    tail.end();
    assert.deepEqual(tail.written, ['xy [secret]']);
});

test('a shorter value found where a longer one may still be arriving waits for the next chunk', () => {
    const patterns = ['abcdefgh', 'abcde'];
    const longer = masker(patterns);
    longer.push('Zabcdefg');
    assert.deepEqual(longer.written, ['Z'], 'the shorter value begins at the cut: the longer one could still follow');
    longer.push('h');
    assert.deepEqual(longer.written, ['Z', '[secret]']);
    longer.end();
    assert.deepEqual(longer.written, ['Z', '[secret]'], 'no tail of the longer value is written');

    const shorter = masker(patterns);
    shorter.push('Zabcdefg');
    shorter.end();
    assert.deepEqual(shorter.written, ['Z', '[secret]fg'], 'when nothing follows, the shorter value is what was there');

    const before = masker(patterns);
    before.push('ZZabcdeXXX');
    assert.deepEqual(before.written, ['ZZ[secret]'], 'before the cut the longest value would be whole, so the shorter one is taken');
    before.end();
    assert.deepEqual(before.written, ['ZZ[secret]', 'XXX']);
});

test('a value cut between chunks anywhere, or fed one character at a time, is never written', () => {
    const values = ['key-1', 'key-1-and-more', 'two\nline-two-of-it\r\nline-three-of-it', 'emoji-😀-päss'];
    const { patterns } = patternsFor(values);
    const b64 = Buffer.from('key-1-and-more').toString('base64');
    const text = 'a key-1 b key-1-and-more c ' + b64 + ' d line-two-of-it e\nline-three-of-it f emoji-😀-päss g ' + encodeURIComponent('emoji-😀-päss') + ' key-1';
    const masked = 'a [secret] b [secret] c [secret] d [secret] e\n[secret] f [secret] g [secret] [secret]';
    assert.equal(maskText(text, patterns), masked);
    const hidden = ['key-1', b64, 'line-two-of-it', 'line-three-of-it', 'emoji-', 'päss'];
    for (let cut = 0; cut <= text.length; cut++) {
        const two = masker(patterns);
        two.push(text.slice(0, cut));
        two.push(text.slice(cut));
        two.end();
        assert.equal(two.written.join(''), masked, 'cut at ' + cut);
        for (const piece of two.written) for (const value of hidden) assert.ok(!piece.includes(value), 'cut at ' + cut + ': ' + piece);
    }
    for (const size of [1, 2, 3, 7]) {
        const fed = masker(patterns);
        for (let at = 0; at < text.length; at += size) fed.push(text.slice(at, at + size));
        fed.end();
        assert.equal(fed.written.join(''), masked, size + ' at a time');
        for (const piece of fed.written) assert.ok(!/[\ud800-\udbff]$/.test(piece) && !/^[\udc00-\udfff]/.test(piece), 'a surrogate pair was cut: ' + JSON.stringify(piece));
    }
});

test('the cut never falls inside a surrogate pair', () => {
    const odd = masker(['abcde']);
    odd.push('x😀zzz');
    assert.deepEqual(odd.written, ['x'], 'the cut after the pair\'s first half moves back before it');
    odd.end();
    assert.deepEqual(odd.written, ['x', '😀zzz']);

    const even = masker(['abcde']);
    even.push('xy😀zzzz');
    assert.deepEqual(even.written, ['xy😀'], 'a cut after a whole pair stays where it is');
    even.end();
    assert.deepEqual(even.written, ['xy😀', 'zzzz']);

    const first = masker(['abcde']);
    first.push('😀zzz');
    assert.deepEqual(first.written, [], 'a pair that begins the buffer is held whole, and no empty piece is written');
    first.end();
    assert.deepEqual(first.written, ['😀zzz']);

    const many = masker(['abcde']);
    many.push('a' + '😀'.repeat(10));
    assert.deepEqual(many.written, ['a' + '😀'.repeat(8)]);
    many.end();
    assert.deepEqual(many.written, ['a' + '😀'.repeat(8), '😀😀']);
});

test('with nothing to hide, text passes as it comes and an empty piece is not written', () => {
    const plain = masker([]);
    plain.push('abc');
    plain.push('');
    plain.push('d');
    plain.end();
    assert.deepEqual(plain.written, ['abc', 'd']);
});

test('maskStream decodes a UTF-8 character cut between Buffer chunks, inside a value and outside it', async () => {
    const value = 'pä€😀-key';
    const { patterns } = patternsFor([value]);
    const bytes = Buffer.from('é€😀 ' + value + ' ü ' + Buffer.from(value).toString('base64') + ' 😀');
    for (const size of [1, 2, 3, 5]) {
        const chunks = [];
        for (let at = 0; at < bytes.length; at += size) chunks.push(bytes.subarray(at, at + size));
        const written = await streamed(patterns, chunks);
        assert.equal(written.join(''), 'é€😀 [secret] ü [secret] 😀', size + ' bytes at a time');
        for (const piece of written) assert.ok(!piece.includes('�') && piece !== '', JSON.stringify(piece));
    }
    // With nothing to hide the characters are still whole
    const euro = Buffer.from('a€b');
    assert.deepEqual(await streamed([], [euro.subarray(0, 2), euro.subarray(2, 3), euro.subarray(3, 4), euro.subarray(4)]), ['a', '€', 'b']);
});

test('maskStream takes string chunks, and masks a value split between them', async () => {
    assert.equal((await streamed(['abcdef'], ['one abc', 'def two'], { encoding: 'utf8' })).join(''), 'one [secret] two');
    assert.deepEqual(await streamed([], ['plain ', 'text'], { encoding: 'utf8' }), ['plain ', 'text']);
});

test('maskStream writes what the decoder and the masker still hold when the stream ends', async () => {
    // A value at the very end is in the hold: the end masks it
    assert.equal((await streamed(['abcdef'], [Buffer.from('tail abcdef')])).join(''), 'tail [secret]');
    // A character cut short by the end of the stream is written as the replacement character, not dropped
    assert.equal((await streamed(['abcdef'], [Buffer.from([0x61, 0x62, 0xe2, 0x82])])).join(''), 'ab�');
    assert.deepEqual(await streamed([], [Buffer.from([0x61, 0xe2, 0x82])]), ['a', '�']);
    // An empty stream writes nothing
    assert.deepEqual(await streamed(['abcdef'], []), []);
});

test('maskStream settles on an error as on an end, and writes what is held once when both come', async () => {
    for (const events of [['error'], ['end'], ['end', 'error'], ['error', 'end'], ['end', 'end']]) {
        const written = [];
        const stream = new EventEmitter();
        const done = maskStream(stream, ['abcdef'], (text) => written.push(text));
        stream.emit('data', Buffer.from('one abcdef two abc'));
        stream.emit('data', 'def');
        for (const event of events) stream.emit(event, new Error('gone'));
        await done;
        assert.equal(written.join(''), 'one [secret] two [secret]', events.join(' then '));
        assert.deepEqual(written, ['one [secret] tw', 'o [secret]'], events.join(' then '));
    }
});
