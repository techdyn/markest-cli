/**
 * Regression (2026-11-22): on a Windows machine short of memory, the system's
 * PowerShell took from three to over forty seconds to start, and a sealing that
 * Windows' Data Protection API did complete, in 31 seconds, was killed at the
 * twenty seconds every store program was given and reported as "cannot be used
 * here (it answered null)" - a working store refused, and the cause hidden. A
 * program stopped for taking too long now says so, and the Data Protection API
 * is given the time a cold PowerShell can take.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DPAPI_TIMEOUT_MS, SecretStoreUnavailable, dpapiStore, runProcess } from '../../src/store/secret-store.mjs';

test('a program stopped for taking too long says it did not finish in time, not what it answered', async () => {
    const slow = await runProcess(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { timeoutMs: 100 });
    assert.equal(slow.error?.code, 'ETIMEDOUT');
    assert.equal(slow.error.message, 'it did not finish within 0.1 seconds');
});

test('a store whose program is stopped for time says so, in its one line', async () => {
    const where = await mkdtemp(join(tmpdir(), 'markest-slow-store-'));
    const timedOut = async () => ({ code: null, stdout: '', stderr: '', error: Object.assign(new Error('it did not finish within 120 seconds'), { code: 'ETIMEDOUT' }) });
    await assert.rejects(dpapiStore(where, { run: timedOut }).write(Buffer.alloc(32, 7)), (error) => error instanceof SecretStoreUnavailable
        && error.message === 'The Windows Data Protection API cannot be used here (it did not finish within 120 seconds).');
});

test('the Data Protection API is given the time a cold PowerShell can take, to seal and to open', async () => {
    const where = await mkdtemp(join(tmpdir(), 'markest-slow-store-'));
    const asked = [];
    const run = async (command, args, options = {}) => {
        asked.push(options.timeoutMs);
        return { code: 0, stdout: asked.length === 1 ? 'U0VBTEVE' : Buffer.alloc(32, 7).toString('base64'), stderr: '', error: null };
    };
    const store = dpapiStore(where, { run });
    await store.write(Buffer.alloc(32, 7));
    await store.read();
    assert.ok(DPAPI_TIMEOUT_MS >= 120000, 'at least two minutes: 31 seconds were seen for one sealing');
    assert.deepEqual(asked, [DPAPI_TIMEOUT_MS, DPAPI_TIMEOUT_MS]);
});
