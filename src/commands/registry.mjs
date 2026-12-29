/**
 * @module cli/commands/registry
 * @description Every command the tool has, by name, in the order its help
 *              lists them: signing in first, then publishing, reading, managing, the
 *              artifact's history, its conversation and its readers, searching,
 *              the keys of encrypted artifacts, the secret slots of an artifact, websites checked,
 *              imported and downloaded, and every agent tool the site has. A command is an object with its name, a one-line summary,
 *              its usage and help, its own flags, `parse` (what was asked, or a
 *              usage error), `needsKey` and `run`; a module offers one
 *              (`command`) or several (`commands`).
 *
 * @input None
 * @output `COMMANDS`, a Map of name to command; `commandList()`
 * @dependencies cli/commands/*
 */

import { commands as auth } from './auth.mjs';
import { command as publish } from './publish.mjs';
import { commands as draft } from './draft.mjs';
import { commands as reading } from './reading.mjs';
import { commands as artifacts } from './artifacts.mjs';
import { commands as settings } from './settings.mjs';
import { commands as images } from './images.mjs';
import { commands as history } from './history.mjs';
import { commands as conversation } from './conversation.mjs';
import { commands as sharing } from './sharing.mjs';
import { commands as search } from './search.mjs';
import { commands as tools } from './tools.mjs';
import { data } from './data.mjs';
import { workflow } from './workflow.mjs';
import { template } from './template.mjs';
import { commands as keys } from './keys.mjs';
import { commands as secrets } from './secrets.mjs';
import { command as mcp } from './mcp.mjs';
import { command as site } from './site.mjs';

const ALL = [...auth, publish, ...draft, ...reading, ...artifacts, ...settings, ...images, ...history, ...conversation, ...sharing, ...secrets, site, ...search, ...keys, mcp, data, workflow, template, ...tools];

export const COMMANDS = new Map(ALL.map((one) => [one.name, one]));

/** The commands as their help lists them. */
export function commandList() {
    return ALL.map((one) => ({ name: one.name, usage: one.usage, summary: one.summary }));
}
