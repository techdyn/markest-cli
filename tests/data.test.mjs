import test from 'node:test';
import assert from 'node:assert/strict';
import { startFakeMarkest } from './support/fake-markest.mjs';
import { against } from './support/cli-harness.mjs';

test('data selects the service, export view and unmodified archive', async () => {
    const tools = Object.fromEntries(['services', 'service', 'export', 'import'].map(op => ['markest_data_' + op, args => ({op, args})]));
    const site = await startFakeMarkest({tools});
    try {
        const cli = against(site);
        for (const [args, op, expected] of [
            [['list'], 'services', {}], [['read', 'abc'], 'service', {service_id:'abc'}],
            [['export', 'abc', 'live'], 'export', {service_id:'abc',view:'live'}],
            [['import', '-'], 'import', {archive:'{"version":1}'}],
        ]) {
            const result = await cli(['data', ...args], {stdin:'{"version":1}'});
            assert.equal(result.code, 0, result.stderr);
            assert.deepEqual(JSON.parse(result.stdout), {op, args:expected});
        }
        for (const args of [[], ['publish'], ['export','id'], ['import','id'], ['list','extra']]) {
            assert.equal((await cli(['data', ...args])).code, 2);
        }
    } finally { await site.close(); }
});

test('import checks non-empty UTF-8 byte length before sending an archive', async () => {
    const site = await startFakeMarkest({tools:{markest_data_import:({archive}) => ({bytes:Buffer.byteLength(archive)})}});
    try {
        const cli = against(site);
        const limit = JSON.stringify('é'.repeat(524287));
        const valid = await cli(['data','import','-'], {stdin:limit});
        assert.equal(valid.code, 0, valid.stderr);
        assert.deepEqual(JSON.parse(valid.stdout), {bytes:1048576});
        for (const stdin of ['',limit+' ']) {
            const result = await cli(['data','import','-'], {stdin});
            assert.equal(result.code, 1);
            assert.match(result.stderr,/Expected a JSON export of at most 1 MiB\./);
        }
    } finally { await site.close(); }
});
