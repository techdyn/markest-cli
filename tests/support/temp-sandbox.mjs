/**
 * @module cli/tests/support/temp-sandbox
 * @description Preloaded into every test process (`node --import`): the
 *              system's temporary directory becomes a folder of this process's
 *              own, which is removed, with whatever the tests made in it, when
 *              the process exits. A full run used to leave over three thousand
 *              `markest-*` folders in the real temporary directory, every run.
 *              Processes the tests start inherit the folder through the
 *              environment, so what they make goes with it.
 *
 * @input The real temporary directory at start-up
 * @output TMPDIR, TEMP and TMP pointing at the process's own folder
 * @dependencies node:fs, node:os, node:path
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'markest-test-run-'));
for (const name of ['TMPDIR', 'TEMP', 'TMP']) process.env[name] = root;
process.once('exit', () => rmSync(root, { recursive: true, force: true }));
