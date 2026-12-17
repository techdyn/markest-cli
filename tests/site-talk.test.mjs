/**
 * What the site commands share in speaking and answering
 * (cli/import/site-talk): the sign-in before the key, no credential at all for
 * a link that is its own, the time a request is given, what is said while the
 * site asks to wait, and a refusal said one way.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { sayRefusal, siteClient, UPLOAD_TIMEOUT_MS } from '../src/import/site-talk.mjs';

const sink = () => ({ text: '', write(chunk) { this.text += chunk; } });

/** A site that answers each request with the next of `answers`, and keeps what it was asked. */
function fakeSite(answers = [[200, {}]]) {
    const asked = [];
    const fetch = async (url, init) => {
        asked.push({ url: String(url), headers: init.headers, signal: init.signal });
        const [status, body, headers] = answers[Math.min(asked.length - 1, answers.length - 1)];
        return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...(headers ?? {}) } });
    };
    return { asked, fetch };
}

const signedIn = { present: true, kind: 'oauth', bearer: async () => 'eyJsigned', secrets: () => ['eyJsigned'], renew: async () => {} };
const context = (site, more = {}) => ({ baseUrl: 'https://site.example', key: 'mk_live_0123456789abcdef', fetch: site.fetch, sleep: async () => {}, version: '9', stdout: sink(), stderr: sink(), ...more });

test('the client speaks with the key, with the sign-in when there is one, and with neither when anonymous', async () => {
    const site = fakeSite();
    await siteClient(context(site)).request('GET', '/a');
    await siteClient(context(site, { auth: signedIn })).request('GET', '/b');
    await siteClient(context(site, { auth: { ...signedIn, present: false } })).request('GET', '/c');
    await siteClient(context(site, { auth: signedIn }), { anonymous: true }).request('GET', '/d');
    await siteClient(context(site), { anonymous: true }).request('GET', '/e');
    await siteClient(context(site, { key: undefined })).request('GET', '/f');
    assert.deepEqual(site.asked.map((one) => one.headers.Authorization), [
        'Bearer mk_live_0123456789abcdef', 'Bearer eyJsigned', 'Bearer mk_live_0123456789abcdef', undefined, undefined, undefined,
    ]);
    assert.equal(site.asked[0].url, 'https://site.example/a');
    assert.equal(site.asked[0].headers['User-Agent'].startsWith('markest-cli/9 '), true);
});

test('a request is given ten minutes, or what the run says', async () => {
    assert.equal(UPLOAD_TIMEOUT_MS, 600000);
    const never = (url, init) => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
    // The request's own timer does not hold the process open, so the test holds it
    const held = setTimeout(() => {}, 8000);
    try {
        await assert.rejects(siteClient(context({ fetch: never }, { timeoutMs: 40 })).request('POST', '/x', { wait: false }), (error) => error.lost === true);
    } finally {
        clearTimeout(held);
    }
});

test('while the site asks to wait, the command says for how long', async () => {
    const site = fakeSite([[429, { error: { code: 'rate_limited', message: 'Slow down.' } }, { 'retry-after': '2' }], [200, { ok: true }]]);
    const slept = [];
    const ctx = context(site, { sleep: async (ms) => { slept.push(ms); } });
    const answer = await siteClient(ctx).request('GET', '/x');
    assert.equal(answer.status, 200);
    assert.deepEqual(slept, [2000]);
    assert.equal(ctx.stderr.text, 'The site asked to wait (429); trying again in 2 s.\n');
});

test('a refusal is said on stderr, as one JSON object on stdout with --json, and gives its exit code', () => {
    const outcome = { exit: 4, status: 403, code: 'permission', message: 'Not yours.', retryAfter: null, report: null };
    const plain = context(fakeSite());
    assert.equal(sayRefusal(plain, outcome), 4);
    assert.equal(plain.stdout.text, '');
    assert.equal(plain.stderr.text.startsWith('markest: '), true);
    assert.match(plain.stderr.text, /Not yours\./);
    const json = context(fakeSite(), { json: true });
    assert.equal(sayRefusal(json, outcome, { left_out: [] }), 4);
    assert.deepEqual(JSON.parse(json.stdout.text), { error: { code: 'permission', message: 'Not yours.' }, status: 403, left_out: [] });
    assert.equal(json.stdout.text.endsWith('\n'), true);
    assert.equal(json.stderr.text, plain.stderr.text);
});
