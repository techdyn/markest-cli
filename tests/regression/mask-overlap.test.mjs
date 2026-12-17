/**
 * Secrets whose occurrences overlap in what a command prints are masked as one
 * stretch, however the output arrives (CU-20261216-MG03). The masker matched
 * one regular expression of all the patterns, which takes the leftmost match
 * and moves on, so with the values `abcd` and `cdefgh` the text `abcdefgh`
 * came out as `[secret]efgh`: four characters of the second value shown. And a
 * multi-line value whose lines end with a lone carriage return had none of its
 * lines masked on their own. A stretch's mask is written when it begins and the
 * masker keeps only the characters where a value could still begin, so a value
 * that overlaps itself printed in a long run costs no more than other output (a
 * first fix that held the whole stretch took 37 s for 20,000 one-character
 * pieces).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createMasker, maskedRanges, maskText, patternsFor } from '../../src/core/mask-stream.mjs';

/** What a masker writes for these chunks, all of it. */
function streamed(patterns, chunks, options) {
    const written = [];
    const masker = createMasker(patterns, (text) => written.push(text), options);
    for (const chunk of chunks) masker.push(chunk);
    masker.end();
    return written.join('');
}

test('overlapping values are one mask, and no part of either is shown', () => {
    const { patterns } = patternsFor(['abcd', 'cdefgh']);
    assert.equal(maskText('abcdefgh', patterns), '[secret]');
    assert.equal(maskText('x abcdefgh y cdefgh abcd', patterns), 'x [secret] y [secret] [secret]');
    assert.deepEqual(maskedRanges('abcdefgh', ['abcd', 'cdefgh']), [[0, 8]]);
    assert.deepEqual(maskedRanges('abcdabcd', ['abcd']), [[0, 4], [4, 8]], 'two that only touch stay two');
    assert.deepEqual(maskedRanges('aaaaaa', ['aaaa']), [[0, 6]], 'one value overlapping itself');
});

test('overlapping values are masked whole wherever the output is cut, and one character at a time', () => {
    const { patterns } = patternsFor(['abcd', 'cdefgh']);
    const text = 'xx abcdefgh yy';
    for (let cut = 0; cut <= text.length; cut++) {
        assert.equal(streamed(patterns, [text.slice(0, cut), text.slice(cut)]), 'xx [secret] yy', 'cut at ' + cut);
    }
    assert.equal(streamed(patterns, [...text]), 'xx [secret] yy');
});

test('a masked stretch has its mask written when it begins, and stays open while a value could still begin inside it', () => {
    const written = [];
    const masker = createMasker(['abcd', 'cdefgh'], (text) => written.push(text));
    masker.push('xxabcdef');
    assert.deepEqual(written, ['xx[secret]'], 'abcd is masked at once; cdef could begin cdefgh, so the stretch stays open');
    masker.push('gh');
    assert.deepEqual(written, ['xx[secret]'], 'cdefgh joins the open stretch: no second mask, and nothing of it shown');
    masker.push(' yy');
    masker.end();
    assert.equal(written.join(''), 'xx[secret] yy');

    const plain = [];
    const other = createMasker(['abcd', 'cdefgh'], (text) => plain.push(text));
    other.push('xxabcdXYZW');
    other.push('cdefgh');
    other.end();
    assert.equal(plain.join(''), 'xx[secret]XYZW[secret]', 'a value after the stretch ends is a mask of its own');
});

test('what follows a stretch that ended before the cut is written at once', () => {
    const written = [];
    createMasker(['abcd', 'cdefgh'], (text) => written.push(text)).push('abcdXXXXXXX');
    assert.deepEqual(written, ['[secret]XX'], 'the last five are held, the rest is written');
});

test('a stretch before the cut does not move the cut into a surrogate pair', () => {
    const written = [];
    const masker = createMasker(['abcd', 'cdefgh'], (text) => written.push(text));
    masker.push('abcdX\ud83d\ude00YYYY');
    assert.deepEqual(written, ['[secret]X'], 'the pair at the cut is held whole');
    masker.end();
    assert.equal(written.join(''), '[secret]X\ud83d\ude00YYYY');
});

test('a stretch that a whole value ends the buffer with is masked at once', () => {
    const written = [];
    createMasker(['cdefgh', 'ghij'], (text) => written.push(text)).push('xxcdefghij');
    assert.deepEqual(written, ['xx[secret]']);
});

test('a value that begins among the held characters is held with them', () => {
    const written = [];
    createMasker(['abcd', 'cdefgh'], (text) => written.push(text)).push('xxabcdQ');
    assert.deepEqual(written, ['xx'], 'abcd begins at the cut: nothing of it is written yet');
});

test('a value inside a longer one is not written before the longer one can be seen', () => {
    // zzabcdyy holds abcd: while zz waits, abcd must wait with it, or zz is shown
    const written = [];
    const masker = createMasker(['abcd', 'zzabcdyy'], (text) => written.push(text));
    masker.push('QQzzabcd');
    masker.push('yy');
    masker.end();
    assert.equal(written.join(''), 'QQ[secret]');
});

test('a stretch that keeps growing is one mask, written at once, and the masker keeps no more than the hold', { timeout: 20000 }, () => {
    const { patterns } = patternsFor(['aaaa']);
    const held = [];
    const masker = createMasker(patterns, (text) => held.push(text));
    for (let i = 0; i < 30; i++) masker.push('a');
    assert.deepEqual(held, ['[secret]'], 'the mask is written as soon as the stretch begins, and once');
    masker.end();
    assert.deepEqual(held, ['[secret]']);

    // A value that overlaps itself, printed a character at a time: each piece is cheap however long the run
    const many = [];
    const long = createMasker(patterns, (text) => many.push(text));
    const started = performance.now();
    for (let i = 0; i < 200000; i++) long.push('a');
    long.push('b');
    long.end();
    assert.equal(many.join(''), '[secret]b');
    assert.ok(performance.now() - started < 10000, 'linear in the output, not in its square');
});

test('a multi-line value is masked line by line whatever its lines end with', () => {
    for (const ending of ['\n', '\r\n', '\r']) {
        const { patterns } = patternsFor(['first-line' + ending + 'second-line']);
        assert.ok(patterns.includes('first-line') && patterns.includes('second-line'), JSON.stringify(ending));
        assert.equal(maskText('a first-line b second-line c', patterns), 'a [secret] b [secret] c', JSON.stringify(ending));
    }
});

/** A small generator, so a failure can be run again from its seed. */
function random(seed) {
    let state = seed >>> 0;
    return (n) => { state = (state * 1664525 + 1013904223) >>> 0; return state % n; };
}

test('streamed in any pieces, the output is the whole text masked at once, and every covered character is masked', () => {
    for (let seed = 1; seed <= 300; seed++) {
        const pick = random(seed);
        const word = (min, max) => Array.from({ length: min + pick(max - min + 1) }, () => 'ab'[pick(2)]).join('');
        const patterns = patternsFor(Array.from({ length: 1 + pick(3) }, () => word(4, 7))).patterns.filter((one) => /^[ab]+$/.test(one));
        const text = word(0, 40);
        const whole = maskText(text, patterns);
        // Every character some occurrence covers is inside a mask: marked by brute force
        const covered = Array(text.length).fill(false);
        for (const one of patterns) for (let at = 0; at + one.length <= text.length; at++) if (text.startsWith(one, at)) covered.fill(true, at, at + one.length);
        let expected = '';
        for (let i = 0; i < text.length; i++) {
            if (!covered[i]) expected += text[i];
            else if (i === 0 || !covered[i - 1] || startsAt(text, patterns, i, covered)) expected += '[secret]';
        }
        assert.equal(whole, expected, 'seed ' + seed);
        const chunks = [];
        for (let at = 0; at < text.length;) { const size = 1 + pick(6); chunks.push(text.slice(at, at + size)); at += size; }
        assert.equal(streamed(patterns, chunks), whole, 'seed ' + seed + ' chunks ' + JSON.stringify(chunks));
    }
});

/** Whether a new mask begins at i: an occurrence starts at i and none that covers i - 1 runs past it. */
function startsAt(text, patterns, i, covered) {
    if (!patterns.some((one) => text.startsWith(one, i))) return false;
    for (const one of patterns) for (let at = Math.max(0, i - one.length + 1); at < i; at++) if (text.startsWith(one, at) && at + one.length > i) return false;
    return covered[i - 1];
}
