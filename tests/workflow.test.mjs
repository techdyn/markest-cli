import test from 'node:test';
import assert from 'node:assert/strict';
import {startFakeMarkest} from './support/fake-markest.mjs';
import {against} from './support/cli-harness.mjs';
import {COMMANDS} from '../src/commands/registry.mjs';

test('workflow asks for scopes only by choice and passes each operation to MCP', async () => {
    const parse = COMMANDS.get('login').parse;
    assert.equal(parse({}, []).scope, undefined);
    assert.equal(parse({workflows:true, data:true}, []).scope, 'pastes.read pastes.write data.read data.write workflows.read workflows.write workflows.run');
    assert.ok(parse({'with-key':true, workflows:true}, []).usageError);
    const operations = ['list','read','create','draft','runs','run','start','cancel'];
    const tools = Object.fromEntries(operations.map(op => ['markest_workflow_' + op, args => ({op, args})]));
    const site = await startFakeMarkest({tools});
    try {
        const cli = against(site);
        for (const op of operations) {
            const args = op === 'list' ? [] : op === 'create' ? ['-'] : ['draft', 'cancel'].includes(op) ? ['id', '-'] : ['id'];
            const out = await cli(['workflow', op, ...args], {stdin:op === 'cancel' ? '  proof\n' : '{"name":"Report"}'});
            assert.equal(out.code, 0, out.stderr);
            const result = JSON.parse(out.stdout);
            assert.equal(result.op, op);
            if (op === 'cancel') assert.deepEqual(result.args,{run_id:'id',receipt:'proof'});
            if (op === 'draft') assert.deepEqual(result.args,{name:'Report',workflow_id:'id'});
            if (op === 'create') assert.deepEqual(result.args,{name:'Report'});
            if (op === 'list') assert.deepEqual(result.args,{});
            if (op === 'run') assert.deepEqual(result.args,{run_id:'id'});
            if (['read','runs','start'].includes(op)) assert.deepEqual(result.args,{workflow_id:'id'});
        }
        // Only commands with a positional ID may overwrite a field from stdin.
        const payload = {name:'Report',workflow_id:'supplied'};
        for (const args of [['create','-'], ['draft','target','-']]) {
            const out = await cli(['workflow', ...args], {stdin:JSON.stringify(payload)});
            assert.equal(out.code, 0, out.stderr);
            assert.deepEqual(JSON.parse(out.stdout).args, args[0] === 'create' ? payload : {...payload,workflow_id:'target'});
        }
        assert.equal((await cli(['workflow','activate','id'])).code, 2);
        for (const stdin of ['false','null','[','[]','123']) {
            const result = await cli(['workflow','create','-'], {stdin});
            assert.equal(result.code, 1);
            assert.match(result.stderr,/Expected a workflow JSON object\./);
        }
    } finally { await site.close(); }
});
