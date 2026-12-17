/**
 * @module cli/core/mask-stream
 * @description Keeps secret values out of what a child process prints. `patternsFor`
 *              works out what to hide - each value, its base64 and URL-encoded
 *              forms, and for a multi-line value each line of 8 or more
 *              characters - and which values are too short (under 4 characters)
 *              to hide. `createMasker` replaces every occurrence with `[secret]`
 *              as text arrives in pieces, holding back at most the longest
 *              pattern's length minus one characters so a value split across two
 *              chunks is still found; where occurrences overlap, the whole stretch
 *              they cover is one mask, written when the stretch begins, and a
 *              stretch stays open while a value still arriving could begin inside
 *              it. `maskStream` wires one to a readable stream, decoding
 *              multi-byte UTF-8 split across chunks. A guard
 *              against accidental display, not a guarantee: a program that
 *              transforms a value (reverses it, splits it) still shows it.
 *
 * @input Secret values; text or a readable stream; a write function
 * @output Patterns; masked text; a promise that settles when the stream ends
 * @dependencies node:string_decoder
 */

import { StringDecoder } from 'node:string_decoder';

export const MASK = '[secret]';
/** A value shorter than this is not masked: it would hide ordinary text. */
export const MIN_VALUE = 4;
/** A line of a multi-line value shorter than this is not masked on its own. */
export const MIN_LINE = 8;

/** What to hide for these values, longest first, and the indexes of the values too short to hide. */
export function patternsFor(values) {
    const found = new Set();
    const short = [];
    values.forEach((value, index) => {
        const text = String(value);
        if (text.length < MIN_VALUE) {
            short.push(index);
            return;
        }
        found.add(text);
        // Stryker disable next-line StringLiteral: equivalent - Buffer.from reads a text as UTF-8 when no encoding is named
        const bytes = Buffer.from(text, 'utf8');
        found.add(bytes.toString('base64'));
        found.add(encodeURIComponent(text));
        // Stryker disable next-line Regex,ConditionalExpression: equivalent - a value of one line has only itself as a line, and it is among the patterns already
        if (/[\r\n]/.test(text)) {
            for (const line of text.split(/\r\n|\r|\n/)) if (line.length >= MIN_LINE) found.add(line);
        }
    });
    // Stryker disable next-line EqualityOperator: equivalent - two patterns of one set are never equal
    return { patterns: [...found].sort((a, b) => b.length - a.length || (a < b ? -1 : 1)), short };
}

/**
 * Where the patterns occur in a text, every occurrence, overlapping ones
 * merged: `[start, end)` pairs in order. Two that only touch stay two. With
 * `open`, the text's first `open` characters are one stretch already. Pure.
 */
export function maskedRanges(text, patterns, open = 0) {
    const found = open > 0 ? [[0, open]] : [];
    for (const pattern of patterns) {
        for (let at = text.indexOf(pattern); at !== -1; at = text.indexOf(pattern, at + 1)) found.push([at, at + pattern.length]);
    }
    found.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const [start, end] of found) {
        const last = merged[merged.length - 1];
        if (last !== undefined && start < last[1]) last[1] = Math.max(last[1], end);
        else merged.push([start, end]);
    }
    return merged;
}

/** The text with every stretch the patterns cover replaced by one mask. Pure. */
export function maskText(text, patterns) {
    let out = '';
    let done = 0;
    for (const [start, end] of maskedRanges(text, patterns)) {
        out += text.slice(done, start) + MASK;
        done = end;
    }
    return out + text.slice(done);
}

/**
 * A masker for one stream: `push(text)` writes what is safe to write, `end()`
 * writes the rest. `write` gets masked text only. It keeps at most the longest
 * pattern's length minus one characters, however long a masked stretch grows.
 */
export function createMasker(patterns, write) {
    // Stryker disable next-line ConditionalExpression,BlockStatement: equivalent - with no patterns the general path holds nothing back (the hold is -Infinity) and writes each piece as it comes
    if (patterns.length === 0) {
        return { push: (text) => { if (text !== '') write(text); }, end() {} };
    }
    const hold = Math.max(...patterns.map((one) => one.length)) - 1;
    let buffer = '';
    // The buffer's first `open` characters are inside a stretch whose mask is written already
    let open = 0;
    const emit = (text) => { if (text !== '') write(text); };
    /**
     * Write the buffer before `cut`, masked, and keep the rest. A value still
     * arriving can begin only from `unknown` on: a stretch that reaches past it
     * has its mask written and stays open, keeping only those characters.
     */
    const flush = (cut, unknown) => {
        let out = '';
        let done = 0;
        for (const [start, end] of maskedRanges(buffer, patterns, open)) {
            // A stretch that begins among the held characters is held with them
            if (start >= cut) break;
            // The open stretch has its mask written already
            if (start >= open) out += buffer.slice(done, start) + MASK;
            done = end;
            cut = Math.max(cut, Math.min(end, unknown));
        }
        emit(out + buffer.slice(done, cut));
        buffer = buffer.slice(cut);
        open = Math.max(0, done - cut);
    };
    return {
        push(text) {
            buffer += text;
            let cut = buffer.length - hold;
            // Stryker disable next-line EqualityOperator: equivalent - with exactly the hold in the buffer nothing is before the cut, and nothing is written either way
            if (cut <= 0) return;
            // Not inside a surrogate pair
            if (/[\ud800-\udbff]/.test(buffer[cut - 1])) cut--;
            flush(cut, buffer.length - hold);
        },
        end() {
            flush(buffer.length, buffer.length);
        },
    };
}

/** Read a stream to its end through a masker, decoding UTF-8 across chunk boundaries; settles when the stream ends or fails. */
export function maskStream(stream, patterns, write) {
    // Stryker disable next-line StringLiteral: equivalent - a StringDecoder given no encoding decodes UTF-8
    const decoder = new StringDecoder('utf8');
    const masker = createMasker(patterns, write);
    return new Promise((resolve) => {
        stream.on('data', (chunk) => {
            // Stryker disable next-line ConditionalExpression,StringLiteral: equivalent - the decoder hands a string back as it is
            masker.push(typeof chunk === 'string' ? chunk : decoder.write(chunk));
        });
        let finished = false;
        const finish = () => {
            // Stryker disable next-line ConditionalExpression: equivalent - a second finish finds the decoder and the buffer empty, writes nothing, and settles nothing again
            if (finished) return;
            // Stryker disable next-line BooleanLiteral: equivalent - a second finish writes nothing, as above
            finished = true;
            masker.push(decoder.end());
            masker.end();
            resolve();
        };
        stream.once('end', finish);
        stream.once('error', finish);
    });
}
