/**
 * @module cli/import/site-report
 * @description An import report as a person reads it: its format and summary,
 *              then its issues grouped by category - what cannot be imported
 *              first, what is imported as it is last - each with its count,
 *              what to do and its files, then what the report asks of its
 *              owner: nothing, an approval by its digest, an acknowledgement
 *              that it may hold secrets, or that it cannot be imported at all.
 *              Also the command that imports the site as reviewed, quoted for
 *              a shell and never holding the idempotency key, and the words
 *              for a site that was made: nothing is published, and only a
 *              person publishes. Everything the site sent reaches a terminal
 *              without control characters. Pure.
 *
 * @input A report, or a created import, as the site answers
 * @output Text; a command line
 * @dependencies cli/core/output
 */

import { printable } from '../core/output.mjs';

/** The categories a report sorts its issues into, the worst first, as people are told them. */
const CATEGORIES = [
    ['invalid_package', 'Cannot be imported'],
    ['unsupported_runtime', 'Will not work as it is'],
    ['sensitive_dependency', 'May hold a secret'],
    ['missing_asset', 'Missing files'],
    ['supported_with_adaptation', 'Imported with changes'],
    ['supported', 'Imported as it is'],
];
const SUMMARY = [['pages', 'Pages'], ['files', 'Files'], ['assets', 'Assets'], ['bytes', 'Bytes'], ['renamed', 'Renamed'], ['redirects', 'Redirects']];

/** One line of the site's words: no control characters, no line breaks. */
const line = (value) => printable(value).replace(/\s+/g, ' ').trim();
const list = (value) => (Array.isArray(value) ? value : []);

/** Whether an answer holds a report the command can read. */
export function isReport(report) {
    return report !== null && typeof report === 'object' && typeof report.digest === 'string' && report.digest !== '' && Array.isArray(report.issues);
}

/** Whether a report says the package cannot be imported, whatever is approved. */
export function blocked(report) {
    return report.issues.some((issue) => issue?.category === 'invalid_package');
}

function renderIssue(issue) {
    const files = list(issue.files);
    const action = line(issue.action);
    let text = '  ' + line(issue.code) + ' (' + (Number(issue.count) || files.length || 1) + ')' + (action === '' ? '' : ': ' + action) + '\n';
    for (const file of files) text += '    ' + line(file) + '\n';
    if (Number(issue.files_more) > 0) text += '    ... and ' + Number(issue.files_more) + ' more\n';
    return text;
}

export function renderReport(report) {
    const summary = report.summary ?? {};
    let text = 'Format: ' + (line(report.format) || 'unknown') + '\n'
        + SUMMARY.map(([key, label]) => label + ': ' + (Number(summary[key]) || 0)).join('  ') + '\n\n';
    const issues = report.issues.filter((issue) => issue !== null && typeof issue === 'object');
    const known = new Set(CATEGORIES.map(([category]) => category));
    // A category this version has no words for is still shown, under its own name, after the ones it knows
    const others = [...new Set(issues.map((issue) => issue.category).filter((category) => !known.has(category)))];
    for (const [category, label] of [...CATEGORIES, ...others.map((category) => [category, null])]) {
        const group = issues.filter((issue) => issue.category === category);
        if (group.length === 0) continue;
        text += (label === null ? line(category) : label + ' (' + category + ')') + '\n' + group.map(renderIssue).join('') + '\n';
    }
    if (Number(report.issues_more) > 0) text += '... and ' + Number(report.issues_more) + ' more issues\n\n';
    if (blocked(report)) return text + 'It cannot be imported as it is, whatever is approved.\n';
    if (report.needs_approval) text += 'It needs your approval before it is imported. Review digest: ' + line(report.digest) + '\n';
    if (report.needs_acknowledgement) text += 'It may hold secrets: importing it also needs --acknowledge-sensitive.\n';
    if (!report.needs_approval && !report.needs_acknowledgement) text += 'Nothing needs your approval: it can be imported as it is.\n';
    return text;
}

/** An argument as a POSIX shell takes it: as it is when plain, else in single quotes. */
export function quoted(text) {
    return /^[A-Za-z0-9_.\/:=@%+,-]+$/.test(text) ? text : '\'' + text.replace(/'/g, '\'\\\'\'') + '\'';
}

/** The command that imports the site as reviewed. The idempotency key is never part of it. */
export function repeatCommand({ path, name, slug, workspace = null, format = null, sourceLabel = null, licence = null, acknowledge = false, digest, url = null }) {
    const parts = ['markest', 'site', 'import', quoted(path), '--name', quoted(name), '--slug', quoted(slug)];
    if (workspace !== null) parts.push('--workspace', quoted(workspace));
    if (format !== null) parts.push('--format', quoted(format));
    if (sourceLabel !== null) parts.push('--source-label', quoted(sourceLabel));
    if (licence !== null) parts.push('--licence', quoted(licence));
    parts.push('--accept', quoted(digest));
    if (acknowledge) parts.push('--acknowledge-sensitive');
    if (url !== null) parts.push('--url', quoted(url));
    return parts.join(' ');
}

/** A site that was made, or made before by the same request. */
export function renderCreated(body) {
    const site = body.site ?? {};
    const id = line(site.id);
    const name = line(site.name);
    return (body.replayed ? 'This import was made before: the same draft, "' + name + '", and nothing new.\n' : 'Imported "' + name + '" as a private draft.\n')
        + 'Site: ' + id + '\n'
        + (typeof body.preview_url === 'string' && body.preview_url !== '' ? 'Preview: ' + line(body.preview_url) + '\n' : '')
        + '\nNothing is published. Publishing is done by a person in Markest: open the\n'
        + 'site there and review it, or ask for a review link to give them with\n'
        + '  markest call markest_publish_site \'{"site_id":"' + id + '","build_id":"<build>"}\'\n'
        + '(markest call markest_preview_site makes a build and says its id.)\n';
}
