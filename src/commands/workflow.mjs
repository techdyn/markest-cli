/**
 * @module cli/commands/workflow
 * @description Manage drafts and start activated workflows through OAuth.
 * @input Operation, identifier and optional JSON or receipt on stdin
 * @output Structured workflow or run metadata
 * @dependencies cli/core/command-kit, cli/core/output
 */
import {answer, clientsFor, readAll, Refused} from '../core/command-kit.mjs';
import {jsonLine} from '../core/output.mjs';

const usage = 'markest workflow list | read ID | create - | draft ID - | start ID | runs ID | run RUN | cancel RUN -';

export const workflow = {
    name: 'workflow', usage,
    summary: 'Read, draft and run workflows',
    help: usage + '\nUse markest login --workflows. Pipe a JSON object to create or draft. Pipe the start receipt to cancel.\nActivate and grant access in your browser.\n',
    flags: {},
    parse(values, positionals) {
        const [op, id, pipe] = positionals;
        if (op === 'list' && positionals.length === 1) return {op};
        if (op === 'create' && id === '-' && positionals.length === 2) return {op};
        if (['read','runs','run','start'].includes(op) && id && positionals.length === 2) return {op,id};
        if (['draft','cancel'].includes(op) && id && pipe === '-' && positionals.length === 3) return {op,id};
        return {usageError:usage};
    },
    needsKey: () => true,
    async run(ctx) {
        const {agent} = clientsFor(ctx);
        return answer(ctx, async () => {
            let args = {};
            if (ctx.op === 'create' || ctx.op === 'draft') {
                const text = await readAll(ctx.stdin);
                try { args = JSON.parse(text); } catch { throw new Refused('Expected a workflow JSON object.'); }
                if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Refused('Expected a workflow JSON object.');
            }
            if (ctx.id) args[['run','cancel'].includes(ctx.op) ? 'run_id' : 'workflow_id'] = ctx.id;
            if (ctx.op === 'cancel') args.receipt = (await readAll(ctx.stdin)).trim();
            return agent.call('markest_workflow_' + ctx.op, args);
        }, result => jsonLine(result));
    },
};
