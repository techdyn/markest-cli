/**
 * @module cli/commands/site
 * @description `markest site`: a website made elsewhere checked, imported as
 *              a private draft, or one of yours taken away as a zip. What was
 *              asked is read here - which of check, import and download, the
 *              folder or zip or site it names, and the flags that belong to
 *              it - and each is run by its own module (cli/import/site-import,
 *              cli/import/site-download). Nothing here publishes: a site is
 *              published by a person, in Markest.
 *
 * @input The command's flags and arguments; a run's context
 * @output The exit code
 * @dependencies cli/import/site-import, cli/import/site-download
 */

import { runCheck, runImport } from '../import/site-import.mjs';
import { runDownload } from '../import/site-download.mjs';

const USAGE = 'markest site check <folder|zip>  |  markest site import <folder|zip> --name <name> --slug <slug>  |  markest site download <site-id>';
const FORMATS = ['auto', 'static', 'markest-site'];
const DIGEST = /^[0-9a-f]{64}$/i;
/** A site's id: 26 characters of Crockford's alphabet. */
const SITE_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/i;
/** What an idempotency key may be: 1 to 200 visible ASCII characters, as a header carries them. */
const KEY = /^[\x21-\x7e]{1,200}$/;
const MAX_LABEL = 200;

export const HELP = `Check or import a website made elsewhere, or download one of your sites.

Usage:
  markest site check <folder|zip> [--format <f>]
  markest site import <folder|zip> --name <name> --slug <slug> [options]
  markest site download <site-id> [--live] [--out <file>] [--force]

check says what importing a folder or a zip would do, and makes nothing: a
summary, then the issues by category, each with its files and what to do.

import makes a new private draft site from it. Nothing is published: a site
is published by a person, in Markest. A report with nothing to approve is
imported at once. One that needs approval is printed with the command that
imports it as reviewed (the same command with --accept <digest>), and the
command stops with exit 3. If the files change after the review, the site
answers with the new report to review, exit 3 again.

A folder is sent as one zip, the same bytes every time. Never sent: hidden
files and folders (.git/, .env, .env.* ...), node_modules/, whatever
.markestignore names (gitignore's patterns), and links, which are never
followed. At most 600 files and 50 MB.

Options of import:
  --name <name>            The new site's name
  --slug <slug>            The new site's address part
  --workspace <id>         The workspace to make it in (default: your own space)
  --accept <digest>        Import as reviewed: the digest the report printed
  --acknowledge-sensitive  Import though the report says files may hold secrets
  --source-label <text>    Where the site came from, up to 200 characters
  --licence <text>         Its licence, up to 200 characters
  --idempotency-key <key>  The key that makes a repeated import the same one
                           (default: made from the files, name, slug and
                           workspace, so running the command again after a
                           timeout returns the draft already made). It is
                           never printed
  --format <f>             auto (default), static or markest-site

download writes the site as a zip: as it is being worked on, or as it is
live with --live. To site-<id>-draft.zip (or -live.zip) here, or to --out; a
file already there is left alone unless --force.

Every form takes --json and --url <site>. It acts as your sign-in (markest
login), else the API key in MARKEST_API_KEY, which needs the Sites
permissions; download uses the site's agent tools.

Exit codes: 0 done; 1 failed; 2 asked wrongly; 3 the report needs your
approval; 4 refused as it stands (--json says error.code); 5 the site is
busy or the connection was lost: safe to run again.
`;

export const FLAGS = {
    format: { type: 'string' },
    name: { type: 'string' },
    slug: { type: 'string' },
    workspace: { type: 'string' },
    accept: { type: 'string' },
    'acknowledge-sensitive': { type: 'boolean' },
    'source-label': { type: 'string' },
    licence: { type: 'string' },
    'idempotency-key': { type: 'string' },
    live: { type: 'boolean' },
    out: { type: 'string' },
    force: { type: 'boolean' },
};

/** The flags each form takes. */
const FOR = {
    check: ['format'],
    import: ['format', 'name', 'slug', 'workspace', 'accept', 'acknowledge-sensitive', 'source-label', 'licence', 'idempotency-key'],
    download: ['live', 'out', 'force'],
};

/** A flag's text, trimmed; null when it was not given. */
const text = (value) => (value === undefined ? null : String(value).trim());

/** A label of at most 200 characters, or why it is not one. */
function label(values, flag) {
    const value = text(values[flag]);
    if (value !== null && (value === '' || Array.from(value).length > MAX_LABEL)) return { usageError: '--' + flag + ' is 1 to ' + MAX_LABEL + ' characters' };
    return { value };
}

/** What was asked, or why it cannot be done as asked. */
export function parse(values, positionals) {
    const [action, target, ...extra] = positionals;
    if (!Object.hasOwn(FOR, action ?? '')) return { usageError: 'Say what to do: ' + USAGE };
    const stray = Object.keys(FLAGS).find((flag) => values[flag] !== undefined && !FOR[action].includes(flag));
    if (stray) return { usageError: '--' + stray + ' does not belong to markest site ' + action };
    if (target === undefined) return { usageError: action === 'download' ? 'Name the site: markest site download <site-id>' : 'Name the folder or zip: markest site ' + action + ' <folder|zip>' };
    if (extra.length > 0) return { usageError: 'One at a time; also given: ' + extra.join(' ') };
    if (action === 'download') {
        if (!SITE_ID.test(target)) return { usageError: '"' + target + '" is not a site\'s id' };
        if (values.out === '') return { usageError: '--out names a file' };
        return { action, siteId: target.toUpperCase(), live: Boolean(values.live), out: values.out ?? null, force: Boolean(values.force) };
    }
    const format = values.format ?? 'auto';
    if (!FORMATS.includes(format)) return { usageError: '--format is one of ' + FORMATS.join(', ') };
    // The site's own default is not said to it
    const asked = { action, path: target, format: format === 'auto' ? null : format, urlGiven: values.url ?? null };
    if (action === 'check') return asked;

    const name = text(values.name);
    const slug = text(values.slug);
    if (!name || !slug) return { usageError: 'An import needs --name and --slug: markest site import <folder|zip> --name <name> --slug <slug>' };
    const workspace = text(values.workspace);
    if (workspace === '') return { usageError: '--workspace takes a workspace\'s id' };
    if (values.accept !== undefined && !DIGEST.test(values.accept)) return { usageError: '--accept takes the digest a report printed: 64 hexadecimal characters' };
    // Said without the key itself, which is never printed
    if (values['idempotency-key'] !== undefined && !KEY.test(values['idempotency-key'])) return { usageError: '--idempotency-key is 1 to 200 characters, with no spaces' };
    const source = label(values, 'source-label');
    if (source.usageError) return source;
    const licence = label(values, 'licence');
    if (licence.usageError) return licence;
    return {
        ...asked, name, slug, workspace,
        accept: values.accept === undefined ? null : values.accept.toLowerCase(),
        acknowledge: Boolean(values['acknowledge-sensitive']),
        sourceLabel: source.value, licence: licence.value,
        idempotencyKey: values['idempotency-key'] ?? null,
    };
}

const RUNS = { check: runCheck, import: runImport, download: runDownload };

export const command = {
    name: 'site',
    summary: 'Check or import a website made elsewhere, or download a site',
    usage: 'markest site <check|import|download> ...',
    help: HELP,
    flags: FLAGS,
    parse,
    needsKey: () => true,
    run: (ctx) => RUNS[ctx.action](ctx),
};
