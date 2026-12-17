/**
 * @module cli/import/site-outcome
 * @description What a refusal comes to, for the commands that answer with
 *              more than done or failed. A 429, a 503 and a lost connection -
 *              a request that timed out is one - are temporary: exit 5, safe
 *              to try again, with the seconds the site asked for. A 409 that
 *              says the review went stale waits for approval again: exit 3,
 *              with the report as it is now. Any other 4xx, a tool that
 *              refused and a command's own refusal are refused as they stand:
 *              exit 4. A failure of the site itself and a redirect are exit 1.
 *              Every refusal has a code: the site's own word for it, else what
 *              its status means. Pure.
 *
 * @input An ApiError, an AgentError or a command's Refused
 * @output `{ exit, status, code, message, retryAfter, report }`; that as one JSON object; that in words
 * @dependencies cli/core/output
 */

import { EXIT, printable } from '../core/output.mjs';

/** The exit code of a refusal with this status and code. */
function exitOf(error, status, code) {
    if (error.lost || status === 429 || status === 503) return EXIT.TEMPORARY;
    if (status === 409 && code === 'stale_review') return EXIT.AWAITING_APPROVAL;
    // A 5xx is the site failing, and a 3xx is not the site at all
    if (status >= 500 || (status >= 300 && status < 400)) return EXIT.FAILED;
    // A 4xx, and what was refused in words with no refusing status: a tool, or the command itself
    return EXIT.REFUSED;
}

/** The code of a refusal the site gave none for. */
function codeFor(error, status) {
    if (error.lost) return 'network';
    if (status === 429) return 'rate_limited';
    if (status === 503) return 'busy';
    return status >= 300 ? 'http_' + status : 'refused';
}

export function outcomeOf(error) {
    const status = Number(error.status) || 0;
    const said = error.body?.error?.code ?? error.code;
    const code = typeof said === 'string' && said !== '' ? said : codeFor(error, status);
    const report = error.body?.report;
    return {
        exit: error.exit ?? exitOf(error, status, code),
        status: status === 0 ? null : status,
        code,
        message: error.message,
        retryAfter: error.retryAfter ?? null,
        report: report !== null && typeof report === 'object' && !Array.isArray(report) ? report : null,
    };
}

/** A refusal as the one JSON object `--json` prints. */
export function refusalJson(outcome) {
    return {
        error: { code: outcome.code, message: outcome.message },
        status: outcome.status,
        ...(outcome.retryAfter === null ? {} : { retry_after: outcome.retryAfter }),
        ...(outcome.report === null ? {} : { report: outcome.report }),
    };
}

/** A refusal in words: what was said, its code, and when to try again where that is safe. */
export function refusalText(outcome) {
    let text = printable(outcome.message) + ' (' + printable(outcome.code) + ')\n';
    if (outcome.exit === EXIT.TEMPORARY) {
        // The site answered, so it made nothing; a connection that was lost cannot say
        text += (outcome.status === null ? '' : 'Nothing was made. ') + 'It is safe to run the same command again '
            + (outcome.retryAfter === null ? 'later' : 'in ' + outcome.retryAfter + ' s') + '.\n';
    }
    return text;
}
