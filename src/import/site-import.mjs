/**
 * @module cli/import/site-import
 * @description `markest site check` and `markest site import` from start to
 *              finish. A check reads the folder or the zip, asks the site what
 *              importing it would do and prints the report; nothing is made.
 *              An import with no `--accept` checks first: a report that needs
 *              approval, or an acknowledgement not given, is printed with the
 *              exact command that imports it as reviewed, and the command
 *              stops with exit 3. With `--accept` the site is made with that
 *              digest; a report that has changed since comes back as the new
 *              one to review, exit 3 again. What was left out of a folder is
 *              said, a refusal is said with its code, and the idempotency key
 *              is never printed.
 *
 * @input A run's context: what was asked, `{ key, auth, baseUrl, fetch, sleep, version, json, stdout, stderr }`
 * @output The exit code
 * @dependencies cli/core/command-kit, cli/core/output, cli/import/site-input, cli/import/site-run,
 *               cli/import/site-report, cli/import/site-outcome, cli/import/site-talk
 */

import { isRefusal } from '../core/command-kit.mjs';
import { EXIT, jsonLine, printable } from '../core/output.mjs';
import { readSiteInput } from './site-input.mjs';
import { checkImport, createImport, defaultKey } from './site-run.mjs';
import { blocked, isReport, renderCreated, renderReport, repeatCommand } from './site-report.mjs';
import { outcomeOf, refusalJson, refusalText } from './site-outcome.mjs';
import { sayRefusal, siteClient } from './site-talk.mjs';

/** How many of the paths left out are named; the rest are counted. */
const LEFT_OUT_SHOWN = 10;

/** The folder or zip to send; or the exit code, once why it cannot be sent is said. */
async function inputOf(ctx) {
    const input = await readSiteInput(ctx.path);
    if (input.usageError) {
        ctx.stderr.write('markest: ' + printable(input.usageError) + '\n');
        return { exit: EXIT.USAGE };
    }
    if (input.refusal) {
        // Nothing was sent: the site's own codes, said before it is asked
        return { exit: sayRefusal(ctx, { exit: EXIT.REFUSED, status: null, code: input.refusal.code, message: input.refusal.message, retryAfter: null, report: null }, { left_out: input.leftOut }) };
    }
    if (!ctx.json && input.leftOut.length > 0) {
        const named = input.leftOut.slice(0, LEFT_OUT_SHOWN).map((one) => printable(one.path)).join(', ');
        const more = input.leftOut.length - LEFT_OUT_SHOWN;
        ctx.stderr.write('Left out (' + input.leftOut.length + '): ' + named + (more > 0 ? ', and ' + more + ' more' : '') + '\n');
    }
    return { input };
}

export async function runCheck(ctx) {
    const { input, exit } = await inputOf(ctx);
    if (!input) return exit;
    let report;
    try {
        report = await checkImport(siteClient(ctx), input.zip, { format: ctx.format });
    } catch (error) {
        if (!isRefusal(error)) throw error;
        return refused(ctx, outcomeOf(error), input);
    }
    ctx.stdout.write(ctx.json ? jsonLine({ report, left_out: input.leftOut }) : renderReport(report) + 'Nothing was made.\n');
    return blocked(report) ? EXIT.REFUSED : EXIT.OK;
}

/** A refusal of the site's, with the report it sent along shown to a person too. */
function refused(ctx, outcome, input) {
    if (!ctx.json && isReport(outcome.report)) ctx.stderr.write(renderReport(outcome.report) + '\n');
    return sayRefusal(ctx, outcome, { left_out: input.leftOut });
}

/** The report waits for its owner: it is shown, with the command that imports the site as reviewed. */
function awaiting(ctx, report, input, stale = null) {
    const command = repeatCommand({
        path: ctx.path, name: ctx.name, slug: ctx.slug, workspace: ctx.workspace, format: ctx.format, sourceLabel: ctx.sourceLabel, licence: ctx.licence,
        acknowledge: ctx.acknowledge || Boolean(report.needs_acknowledgement), digest: report.digest, url: ctx.urlGiven,
    });
    if (ctx.json) {
        const said = stale ? refusalJson(stale) : { status: 'needs_approval', report };
        ctx.stdout.write(jsonLine({ ...said, accept: report.digest, acknowledge_sensitive: Boolean(report.needs_acknowledgement), command, left_out: input.leftOut }));
        if (stale) ctx.stderr.write('markest: ' + refusalText(stale));
        return EXIT.AWAITING_APPROVAL;
    }
    if (stale) ctx.stderr.write('markest: ' + refusalText(stale) + 'The report is now:\n\n');
    ctx.stderr.write(renderReport(report) + '\nNothing was made. To import it as reviewed, run:\n');
    ctx.stdout.write(command + '\n');
    return EXIT.AWAITING_APPROVAL;
}

export async function runImport(ctx) {
    const { input, exit } = await inputOf(ctx);
    if (!input) return exit;
    const client = siteClient(ctx);
    try {
        if (ctx.accept === null) {
            const report = await checkImport(client, input.zip, { format: ctx.format });
            if (blocked(report)) {
                if (!ctx.json) ctx.stderr.write(renderReport(report) + '\n');
                return sayRefusal(ctx, { exit: EXIT.REFUSED, status: null, code: 'invalid_package', message: 'This cannot be imported as it is. Nothing was made.', retryAfter: null, report }, { left_out: input.leftOut });
            }
            if (report.needs_approval || (report.needs_acknowledgement && !ctx.acknowledge)) return awaiting(ctx, report, input);
        }
        const made = await createImport(client, input.zip, {
            name: ctx.name, slug: ctx.slug, workspace: ctx.workspace, format: ctx.format, approvedDigest: ctx.accept, acknowledge: ctx.acknowledge,
            sourceLabel: ctx.sourceLabel, licence: ctx.licence,
            idempotencyKey: ctx.idempotencyKey ?? defaultKey({ zip: input.zip, name: ctx.name, slug: ctx.slug, workspace: ctx.workspace }),
        }, { sleep: ctx.sleep });
        ctx.stdout.write(ctx.json ? jsonLine({ ...made, left_out: input.leftOut }) : renderCreated(made));
        return EXIT.OK;
    } catch (error) {
        if (!isRefusal(error)) throw error;
        const outcome = outcomeOf(error);
        if (outcome.exit === EXIT.AWAITING_APPROVAL && isReport(outcome.report)) return awaiting(ctx, outcome.report, input, outcome);
        return refused(ctx, outcome, input);
    }
}
