/**
 * @module cli/import/site-talk
 * @description What the `markest site` commands share in speaking to the site
 *              and answering: the client - the run's sign-in or its key, or
 *              none at all for a link that is its own credential - given long
 *              enough to send a whole zip, and a refusal said one way: one
 *              JSON object on stdout with `--json`, its words on stderr, and
 *              its exit code.
 *
 * @input A run's context `{ key, auth, baseUrl, fetch, sleep, version, json, stdout, stderr }`; an outcome
 * @output A client; the exit code
 * @dependencies cli/core/api-client, cli/core/output, cli/import/site-outcome
 */

import { createClient } from '../core/api-client.mjs';
import { jsonLine } from '../core/output.mjs';
import { refusalJson, refusalText } from './site-outcome.mjs';

/** A zip of 50 MB is sent whole before the site answers, so a request is given ten minutes. */
export const UPLOAD_TIMEOUT_MS = 600000;

/** The client a site command speaks with: the run's sign-in, or its key; `anonymous` carries neither. */
export function siteClient(ctx, { anonymous = false } = {}) {
    return createClient({
        baseUrl: ctx.baseUrl,
        key: anonymous ? '' : ctx.key ?? '',
        auth: !anonymous && ctx.auth?.present ? ctx.auth : null,
        fetch: ctx.fetch,
        sleep: ctx.sleep,
        version: ctx.version,
        timeoutMs: ctx.timeoutMs ?? UPLOAD_TIMEOUT_MS,
        onWait: ({ status, ms }) => ctx.stderr.write('The site asked to wait (' + status + '); trying again in ' + Math.round(ms / 1000) + ' s.\n'),
    });
}

/** A refusal said: one JSON object with `--json`, its words on stderr; its exit code. */
export function sayRefusal(ctx, outcome, more = {}) {
    if (ctx.json) ctx.stdout.write(jsonLine({ ...refusalJson(outcome), ...more }));
    ctx.stderr.write('markest: ' + refusalText(outcome));
    return outcome.exit;
}
