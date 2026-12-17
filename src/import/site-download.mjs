/**
 * @module cli/import/site-download
 * @description `markest site download`: a site taken away as one zip, as it
 *              is being worked on or, with `--live`, as it is live. The site's
 *              agent tool `markest_site_download_link` makes a link good for
 *              ten minutes; the zip is fetched from it with no credential -
 *              the link is its own - and only when it is an address of the
 *              site that was asked, so nothing is fetched from anywhere else.
 *              The link is never printed. What comes back is written only
 *              when it is a zip, and only where a file may be written
 *              (cli/import/site-download-file).
 *
 * @input A run's context: `{ siteId, live, out, force }` and its clients' needs
 * @output The exit code
 * @dependencies cli/core/agent-client, cli/core/command-kit, cli/core/output,
 *               cli/import/site-talk, cli/import/site-download-file, cli/import/site-outcome
 */

import { createAgent } from '../core/agent-client.mjs';
import { isRefusal, Refused } from '../core/command-kit.mjs';
import { EXIT, jsonLine, printable } from '../core/output.mjs';
import { sayRefusal, siteClient } from './site-talk.mjs';
import { targetRefusal, writeDownload } from './site-download-file.mjs';
import { outcomeOf } from './site-outcome.mjs';

/** How a zip with a file in it begins. */
const ZIP_START = 0x04034b50;

/** The link as a path on the site that was asked, or a refusal: a link to anywhere else is not followed. */
export function pathOnSite(link, baseUrl) {
    let url;
    try {
        url = new URL(String(link));
    } catch {
        throw new Refused('The site gave no link to download from.');
    }
    if (url.origin !== new URL(baseUrl).origin) throw new Refused('The site gave a link to another address, which is not followed.');
    return url.pathname + url.search;
}

export async function runDownload(ctx) {
    const which = ctx.live ? 'live' : 'draft';
    const out = ctx.out ?? 'site-' + ctx.siteId + '-' + which + '.zip';
    let bytes;
    try {
        // Looked at before anything is asked of the site: a download counts toward its limit on moving sites
        const before = await targetRefusal(out, { force: ctx.force });
        if (before) throw before;
        const link = await createAgent(siteClient(ctx)).call('markest_site_download_link', { site_id: ctx.siteId, which });
        const answer = await siteClient(ctx, { anonymous: true }).request('GET', pathOnSite(link?.url, ctx.baseUrl), { bytes: true, accept: 'application/zip', idempotent: true });
        bytes = answer.bytes;
        if (bytes.length < 4 || bytes.readUInt32LE(0) !== ZIP_START) throw new Refused('What the site sent is not a zip; nothing was written.');
        await writeDownload(out, bytes, { force: ctx.force });
    } catch (error) {
        if (!isRefusal(error)) throw error;
        return sayRefusal(ctx, outcomeOf(error));
    }
    const done = { site_id: ctx.siteId, which, file: out, bytes: bytes.length };
    ctx.stdout.write(ctx.json ? jsonLine(done) : 'Wrote ' + printable(out) + ' (' + bytes.length + ' bytes): the ' + which + ' version of site ' + ctx.siteId + '.\n');
    return EXIT.OK;
}
