/**
 * @module cli/tests/support/fake-imports
 * @description A stand-in for the site's `POST /api/v2/sites/imports`, inside
 *              the fake site: the zip as the request's body, a check that
 *              answers with the report a test set and makes nothing, and a
 *              create that needs a name and a slug, the reviewed report's
 *              digest when the report needs approval, an acknowledgement
 *              when it asks for one, and answers the same key and the same
 *              bytes with the draft it made before. Each refusal is the
 *              shape the site's is: `{ error: { code, message } }`, with the
 *              report where there is one.
 *
 * @input `{ report }`, which a test may change; the base address
 * @output `answerImport(req, res, record, send)`; the sites made
 * @dependencies node:crypto
 */

import { createHash } from 'node:crypto';

const DIGEST = 'a1'.repeat(32);

/** A report as the site makes one; `more` changes what it says. */
export function fakeReport(more = {}) {
    return {
        format: 'static', digest: DIGEST, input_digest: 'b2'.repeat(32),
        summary: { pages: 2, files: 4, assets: 1, bytes: 37, renamed: 0, redirects: 0 },
        issues: [], issues_more: 0, needs_approval: false, needs_acknowledgement: false, ...more,
    };
}

export function fakeImports({ report = fakeReport(), newId, base }) {
    const state = { report, made: [], byKey: new Map() };

    state.answerImport = function answerImport(req, res, record, send) {
        const refuse = (status, code, message, more = {}) => send(status, { error: { code, message }, ...more });
        if (!/^Bearer \S+$/.test(req.headers.authorization ?? '')) return refuse(401, 'unauthenticated', 'Sign in, or send an API key.');
        if (!['application/zip', 'application/octet-stream'].includes(req.headers['content-type'])) return refuse(400, 'unsupported_format', 'Send the zip as the request body.');
        if (record.bytes.length < 22 || record.bytes.readUInt32LE(record.bytes.length - 22) !== 0x06054b50) return refuse(400, 'malformed_archive', 'This is not a zip of a site.');
        const query = record.query;
        if (query.check_only === '1') return send(200, { report: state.report });
        if (!query.name || !query.slug) return refuse(400, 'validation_error', 'A site needs a name and a slug.');
        const input = createHash('sha256').update(record.bytes).digest('hex');
        const key = req.headers['idempotency-key'];
        if (key !== undefined && state.byKey.has(key)) {
            const before = state.byKey.get(key);
            return before.input === input ? send(200, { ...before.body, replayed: true }) : refuse(409, 'conflict', 'This key was used for other files.');
        }
        if (state.report.needs_approval && query.approved_digest !== state.report.digest) return refuse(409, 'stale_review', 'The report is not the one that was approved.', { report: state.report });
        if (state.report.needs_acknowledgement && query.acknowledge_sensitive !== '1') return refuse(400, 'validation_error', 'Acknowledge that the files may hold secrets.', { report: state.report });
        const id = newId();
        const body = {
            site: { id, name: query.name, hostname: query.slug + '-x1.pages.test', workspace: query.workspace ? { id: query.workspace, name: 'Team' } : null },
            import: { id: newId(), format: state.report.format, input_digest: state.report.input_digest, report_digest: state.report.digest, created_at: '2026-12-16T10:00:00+00:00' },
            preview_url: base() + '/app/sites/' + id + '/preview', replayed: false, report: state.report,
        };
        state.made.push({ ...body, query, key: key ?? null, input });
        if (key !== undefined) state.byKey.set(key, { input, body });
        return send(201, body);
    };

    return state;
}
