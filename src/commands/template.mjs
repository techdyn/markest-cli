/**
 * @module cli/commands/template
 * @description Search listed releases and install a private copy.
 * @input Kind and query or release and stable retry key
 * @output Listings or an installation checklist
 * @dependencies cli/core/command-kit, cli/core/output
 */
import {answer, clientsFor} from '../core/command-kit.mjs';
import {jsonLine} from '../core/output.mjs';

const usage = 'markest template search document|site [query] | install RELEASE RETRY_KEY';

export const template = {
    name:'template', usage,
    summary:'Search Marketplace and install private drafts',
    help:usage + '\nUse markest login --market. Reuse the same retry key for the same copy.\n',
    flags:{},
    parse(values, positionals) {
        const [op, value, extra] = positionals;
        if (positionals.length > 3) return {usageError:usage};
        if (op === 'search' && ['document','site'].includes(value)) return {op,args:{kind:value, query:extra ?? ''}};
        if (op === 'install' && value && extra) return {op,args:{release_id:value, idempotency_key:extra}};
        return {usageError:usage};
    },
    needsKey: () => true,
    async run(ctx) {
        const {agent} = clientsFor(ctx);
        return answer(ctx, () => agent.call('markest_market_' + ctx.op, ctx.args), result => jsonLine(result));
    },
};
