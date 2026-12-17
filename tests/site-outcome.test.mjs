/**
 * What a refusal comes to (cli/import/site-outcome): each exit code from what the
 * site, the connection or a tool said - 5 for what is safe to try again, 3
 * for a review that went stale, 4 for a refusal as it stands, 1 for the
 * rest - with a code a script can read whatever the site sent.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../src/core/api-client.mjs';
import { AgentError } from '../src/core/agent-client.mjs';
import { Refused } from '../src/core/command-kit.mjs';
import { EXIT } from '../src/core/output.mjs';
import { outcomeOf, refusalJson, refusalText } from '../src/import/site-outcome.mjs';

const api = (status, code, more = {}) => new ApiError('Said ' + status + '.', { status, body: code === undefined ? null : { error: { code, message: 'Said ' + status + '.' } }, ...more });

test('a 429, a 503 and a lost connection are temporary: exit 5, with how long the site asked for', () => {
    assert.deepEqual(outcomeOf(api(429, 'rate_limited', { retryAfter: 30 })), { exit: 5, status: 429, code: 'rate_limited', message: 'Said 429.', retryAfter: 30, report: null });
    assert.deepEqual(outcomeOf(api(429, 'rate_limited')), { exit: 5, status: 429, code: 'rate_limited', message: 'Said 429.', retryAfter: null, report: null });
    assert.deepEqual(outcomeOf(api(503, 'busy', { retryAfter: 2 })), { exit: 5, status: 503, code: 'busy', message: 'Said 503.', retryAfter: 2, report: null });
    assert.deepEqual(outcomeOf(new ApiError('The connection to the site was lost: ECONNRESET', { lost: true })), { exit: 5, status: null, code: 'network', message: 'The connection to the site was lost: ECONNRESET', retryAfter: null, report: null });
    assert.equal(EXIT.TEMPORARY, 5);
    assert.equal(outcomeOf(api(429)).exit, EXIT.TEMPORARY);
});

test('a refusal that says no code is given one: what a 429 or a 503 means, else its status', () => {
    assert.equal(outcomeOf(api(429)).code, 'rate_limited');
    assert.equal(outcomeOf(api(503)).code, 'busy');
    assert.equal(outcomeOf(api(404)).code, 'http_404');
    assert.equal(outcomeOf(api(500)).code, 'http_500');
    assert.equal(outcomeOf(api(403, -32001)).code, 'http_403', 'a code that is no word is not one of the site\'s');
    assert.equal(outcomeOf(api(403, '')).code, 'http_403');
    assert.equal(outcomeOf(new ApiError('x', { status: 400, body: { error: 'Bad.' } })).code, 'http_400', 'the older shape, a sentence alone');
    assert.equal(outcomeOf(new ApiError('x', { status: 400, body: 'text' })).code, 'http_400');
});

test('a review that went stale waits for approval again, and carries the report as it is now', () => {
    const report = { digest: 'd'.repeat(64), issues: [] };
    const stale = new ApiError('The report changed.', { status: 409, body: { error: { code: 'stale_review', message: 'The report changed.' }, report } });
    assert.deepEqual(outcomeOf(stale), { exit: 3, status: 409, code: 'stale_review', message: 'The report changed.', retryAfter: null, report });
    assert.equal(outcomeOf(stale).exit, EXIT.AWAITING_APPROVAL);
    assert.equal(outcomeOf(api(409, 'duplicate')).exit, 4, 'any other 409 is a refusal');
    assert.equal(outcomeOf(api(409, 'conflict')).exit, 4);
    assert.equal(outcomeOf(api(400, 'stale_review')).exit, 4, 'only a 409 is a stale review');
    assert.equal(outcomeOf(new ApiError('x', { status: 422, body: { error: { code: 'needs_manual_changes', message: 'x' }, report: [1] } })).report, null, 'a report is an object');
    assert.equal(outcomeOf(new ApiError('x', { status: 422, body: { error: { code: 'needs_manual_changes', message: 'x' }, report: 'no' } })).report, null);
});

test('every other 4xx is refused as it stands: exit 4, with the site\'s code', () => {
    for (const [status, code] of [[400, 'validation_error'], [400, 'invalid_path'], [400, 'malformed_archive'], [400, 'unsupported_format'], [401, 'unauthenticated'], [403, 'permission'], [403, 'disabled'], [404, 'not_found'], [413, 'too_large'], [413, 'too_many_files'], [413, 'asset_too_large'], [422, 'unsupported_runtime'], [422, 'needs_manual_changes'], [422, 'unsupported_asset'], [499, 'x']]) {
        assert.deepEqual(outcomeOf(api(status, code)), { exit: EXIT.REFUSED, status, code, message: 'Said ' + status + '.', retryAfter: null, report: null }, code);
    }
    assert.equal(EXIT.REFUSED, 4);
});

test('a failure of the site itself, and a redirect, are failures: exit 1', () => {
    for (const status of [500, 502, 504, 599, 302, 399]) assert.equal(outcomeOf(api(status)).exit, EXIT.FAILED, String(status));
    assert.equal(outcomeOf(api(300)).exit, 1);
    assert.equal(outcomeOf(api(400)).exit, 4);
    assert.equal(outcomeOf(api(500, 'busy')).exit, 1, 'whatever code it says');
    assert.equal(EXIT.FAILED, 1);
});

test('a tool that refused, and a command\'s own refusal, are refusals as they stand', () => {
    assert.deepEqual(outcomeOf(new AgentError('This site is not live.', { tool: 'markest_site_download_link' })), { exit: 4, status: null, code: 'refused', message: 'This site is not live.', retryAfter: null, report: null });
    assert.deepEqual(outcomeOf(new AgentError('Unknown tool.', { status: 200, code: -32602 })), { exit: 4, status: 200, code: 'refused', message: 'Unknown tool.', retryAfter: null, report: null });
    assert.equal(outcomeOf(new AgentError('Not in your plan.', { status: 403, code: -32001 })).exit, 4);
    assert.equal(outcomeOf(new AgentError('Slow.', { status: 429, retryAfter: 4 })).exit, 5);
    assert.equal(outcomeOf(new AgentError('Slow.', { status: 429, retryAfter: 4 })).retryAfter, 4);
    assert.equal(outcomeOf(new AgentError('Lost.', { lost: true })).exit, 5);
    assert.equal(outcomeOf(new AgentError('Lost.', { lost: true })).code, 'network');
    assert.deepEqual(outcomeOf(new Refused('The file is already there.')), { exit: 4, status: null, code: 'refused', message: 'The file is already there.', retryAfter: null, report: null });
    const own = new Refused('No.');
    own.code = 'exists';
    assert.equal(outcomeOf(own).code, 'exists', 'a command\'s own code is kept');
    const failed = new Refused('No answer.');
    failed.exit = 1;
    assert.equal(outcomeOf(failed).exit, 1, 'and its own exit code');
});

test('a refusal as JSON names its code, its status and what else there is to say, and nothing that is not there', () => {
    assert.deepEqual(refusalJson(outcomeOf(api(403, 'permission'))), { error: { code: 'permission', message: 'Said 403.' }, status: 403 });
    assert.deepEqual(refusalJson(outcomeOf(api(429, 'rate_limited', { retryAfter: 30 }))), { error: { code: 'rate_limited', message: 'Said 429.' }, status: 429, retry_after: 30 });
    assert.deepEqual(refusalJson(outcomeOf(new ApiError('Lost.', { lost: true }))), { error: { code: 'network', message: 'Lost.' }, status: null });
    const report = { digest: 'a'.repeat(64), issues: [] };
    assert.deepEqual(refusalJson(outcomeOf(new ApiError('Stale.', { status: 409, body: { error: { code: 'stale_review', message: 'Stale.' }, report } }))), { error: { code: 'stale_review', message: 'Stale.' }, status: 409, report });
});

test('a refusal in words says when to try again, only when trying again is safe', () => {
    assert.equal(refusalText(outcomeOf(api(403, 'permission'))), 'Said 403. (permission)\n');
    assert.equal(refusalText(outcomeOf(api(429, 'rate_limited', { retryAfter: 30 }))), 'Said 429. (rate_limited)\nNothing was made. It is safe to run the same command again in 30 s.\n');
    assert.equal(refusalText(outcomeOf(api(503, 'busy'))), 'Said 503. (busy)\nNothing was made. It is safe to run the same command again later.\n');
    assert.equal(refusalText(outcomeOf(new ApiError('The connection to the site was lost: ETIMEDOUT', { lost: true }))), 'The connection to the site was lost: ETIMEDOUT (network)\nIt is safe to run the same command again later.\n', 'a lost connection does not say what was made');
    assert.equal(refusalText(outcomeOf(api(500))), 'Said 500. (http_500)\n');
    assert.equal(refusalText(outcomeOf(new ApiError('Bad \u001b[31mthing', { status: 400, body: { error: { code: 'bad\u0007', message: 'x' } } }))), 'Bad [31mthing (bad)\n', 'what the site said reaches a terminal without control characters');
});

test('a plan with no room is refused, not temporary: 403 quota exits 4 (D-20261216-WA07)', () => {
    assert.deepEqual(outcomeOf(api(403, 'quota')), { exit: 4, status: 403, code: 'quota', message: 'Said 403.', retryAfter: null, report: null });
    assert.equal(EXIT.REFUSED, 4);
    assert.deepEqual(refusalJson(outcomeOf(api(403, 'quota'))).error, { code: 'quota', message: 'Said 403.' });
});
