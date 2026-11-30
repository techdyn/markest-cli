/**
 * @module cli/tests/regression/temp-sandbox
 * @description A test process started with the temp sandbox makes its
 *              temporary folders in a folder of its own, and that folder is gone
 *              once the process exits. Before, every full run left thousands of
 *              `markest-*` folders in the build host's /tmp.
 *
 * @input A child process that makes folders the way the tests do, then exits
 * @output Assertions that the folders were inside the sandbox and are gone
 * @dependencies node:test, node:assert/strict, node:child_process, node:fs, node:os, node:path, node:url
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const SANDBOX = pathToFileURL(fileURLToPath(new URL('../support/temp-sandbox.mjs', import.meta.url))).href;

test('folders a test makes under the temporary directory live in the process\'s own folder and are removed at exit', () => {
    const outside = mkdtempSync(join(tmpdir(), 'sandbox-check-'));
    try {
        const script = [
            "const { mkdtempSync, writeFileSync } = await import('node:fs');",
            "const { tmpdir } = await import('node:os');",
            "const { join } = await import('node:path');",
            "const made = [mkdtempSync(join(tmpdir(), 'markest-cli-')), mkdtempSync(join(tmpdir(), 'markest-home-'))];",
            "writeFileSync(join(made[0], 'cap.html'), 'x');",
            "process.stdout.write(JSON.stringify({ root: tmpdir(), made }));",
        ].join('\n');
        const env = { ...process.env, TMPDIR: outside, TEMP: outside, TMP: outside };
        const child = spawnSync(process.execPath, ['--import', SANDBOX, '--input-type=module', '-e', script], { encoding: 'utf8', env });
        assert.equal(child.status, 0, child.stderr);
        const { root, made } = JSON.parse(child.stdout);
        assert.ok(root.startsWith(join(outside, 'markest-test-run-')), 'the temporary directory was the sandbox: ' + root);
        for (const folder of made) {
            assert.ok(folder.startsWith(root), folder + ' was made inside the sandbox');
            assert.equal(existsSync(folder), false, folder + ' was left behind');
        }
        assert.deepEqual(readdirSync(outside), [], 'nothing is left in the real temporary directory');
    } finally {
        rmSync(outside, { recursive: true, force: true });
    }
});
