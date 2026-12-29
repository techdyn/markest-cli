/**
 * @module cli/commands/data
 * @description Read data services and transfer drafts via the authenticated tool client.
 * @input A command and an optional JSON archive on standard input
 * @output Service metadata or a temporary download link
 * @dependencies cli/core/command-kit, cli/core/output
 */
import { answer, clientsFor, readAll, Refused } from '../core/command-kit.mjs';
import { jsonLine } from '../core/output.mjs';

const usage = 'markest data list | read <service> | export <service> live|draft | import -';

export const data = {
    name: 'data',
    usage,
    summary: 'List and read data services, export JSON or import drafts',
    help: usage + '\nExport returns a private link valid for ten minutes. Files may contain personal data.\nPipe the original file into import to create a new service with drafts.\n',
    flags: {},
    parse(values, positionals) {
        const [op, id, view] = positionals;
        if (op === 'list' && positionals.length === 1) return {action:'services', args:{}};
        if (op === 'read' && id && positionals.length === 2) return {action:'service', args:{service_id:id}};
        if (op === 'export' && id && ['live','draft'].includes(view) && positionals.length === 3) return {action:op, args:{service_id:id,view}};
        if (op === 'import' && id === '-' && positionals.length === 2) return {action:op, args:{}};
        return {usageError:usage};
    },
    needsKey: () => true,
    async run(ctx) {
        const {agent} = clientsFor(ctx);
        return answer(ctx, async () => {
            if (ctx.action === 'import') {
                const archive = await readAll(ctx.stdin);
                if (!archive || Buffer.byteLength(archive) > 1048576) throw new Refused('Expected a JSON export of at most 1 MiB.');
                return agent.call('markest_data_import', {archive});
            }
            return agent.call('markest_data_' + ctx.action, ctx.args);
        }, result => jsonLine(result));
    },
};
