import test from 'node:test';
import assert from 'node:assert/strict';
import {startFakeMarkest} from './support/fake-markest.mjs';
import {against} from './support/cli-harness.mjs';

test('search the catalogue and retry a private installation', async () => {
    const site = await startFakeMarkest({tools:{markest_market_search:args => args, markest_market_install:args => args}});
    try {
        const cli = against(site);
        const search = await cli(['template','search','document','Notes']);
        assert.deepEqual(JSON.parse(search.stdout),{kind:'document', query:'Notes'});
        const installed = await cli(['template','install','abc','retry-1']);
        assert.deepEqual(JSON.parse(installed.stdout), {release_id:'abc', idempotency_key:'retry-1'});
        assert.equal((await cli(['template','install','abc'])).code, 2);
        assert.equal((await cli(['template','publish','abc'])).code, 2);
    } finally { await site.close(); }
});
