/**
 * @module cli/import/site-run
 * @description The two requests an import is made of, to the site's
 *              `POST /api/v2/sites/imports`: a check, which makes nothing and
 *              answers with a report, and the create, which sends the same
 *              bytes again with the reviewed report's digest. The zip is the
 *              request's body, as its own bytes; the credential goes in the
 *              Authorization header and never in the address. Neither request
 *              waits out a busy site: its refusal is the caller's to report.
 *              A check is safe to repeat, so a lost connection is tried again.
 *              A create carries an idempotency key - by default the SHA-256
 *              of the zip's own SHA-256, the name, the slug and the
 *              workspace, so the same request made again is the same key and
 *              the site answers with the draft it made before - and is tried
 *              again once, with that key, after a lost connection or a
 *              gateway's 502 or 504. A create with no key is never tried
 *              again.
 *
 * @input A client from cli/core/api-client; the zip; what was asked
 * @output The report; the created import as the site answers; ApiError or Refused
 * @dependencies node:crypto, cli/core/api-client, cli/core/command-kit, cli/import/site-report
 */

import { createHash } from 'node:crypto';
import { ApiError } from '../core/api-client.mjs';
import { Refused } from '../core/command-kit.mjs';
import { isReport } from './site-report.mjs';

export const IMPORTS_PATH = '/api/v2/sites/imports';
/** How long a create waits before its one retry. */
export const RETRY_MS = 1000;

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The key a create carries when none was given: the same for the same bytes, name, slug and workspace. */
export function defaultKey({ zip, name, slug, workspace = null }) {
    return sha256(JSON.stringify(['markest-cli-site-import', sha256(zip), name, slug, workspace ?? '']));
}

/** An answer the command cannot read is a failure, not a refusal of the site's. */
function unreadable() {
    const error = new Refused('The site gave no answer this command can read.');
    error.code = 'unreadable';
    error.exit = 1;
    return error;
}

/** Only what was said goes into the address. */
function queryOf(fields) {
    return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null && value !== undefined));
}

/** What an import of this zip would do. Nothing is made. */
export async function checkImport(client, zip, { format = null } = {}) {
    const answer = await client.request('POST', IMPORTS_PATH, {
        body: zip, contentType: 'application/zip', query: queryOf({ check_only: '1', format }), wait: false, idempotent: true,
    });
    if (!isReport(answer.body?.report)) throw unreadable();
    return answer.body.report;
}

/** Make the site: a new private draft, or the one this key made before. */
export async function createImport(client, zip, { name, slug, workspace = null, format = null, approvedDigest = null, acknowledge = false, sourceLabel = null, licence = null, idempotencyKey = null }, { sleep = pause } = {}) {
    const query = queryOf({
        name, slug, workspace, format, approved_digest: approvedDigest, acknowledge_sensitive: acknowledge ? '1' : null, source_label: sourceLabel, licence,
    });
    const send = () => client.request('POST', IMPORTS_PATH, {
        body: zip, contentType: 'application/zip', query, headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}, wait: false,
    });
    let answer;
    try {
        answer = await send();
    } catch (error) {
        const unanswered = error instanceof ApiError && (error.lost || error.status === 502 || error.status === 504);
        // Without its key a second create could make a second site
        if (!unanswered || !idempotencyKey) throw error;
        await sleep(RETRY_MS);
        answer = await send();
    }
    if (typeof answer.body?.site?.id !== 'string') throw unreadable();
    return answer.body;
}
