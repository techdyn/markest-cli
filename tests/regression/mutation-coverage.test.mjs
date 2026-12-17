/**
 * Every module of the package is mutated by exactly one group of
 * scripts/mutate.mjs. The secrets feature (0.4.0) added src/core/mask-stream.mjs,
 * which the core group mutated without running its test, so it scored 0, and
 * src/commands/secrets.mjs and secret-run.mjs, which no group mutated at all;
 * nothing said so. A module left out, or mutated twice, now fails here
 * (CU-20261216-MG01). src/site/ is the site's own code, copied in and
 * mutation-tested in the site.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GROUPS } from '../../scripts/mutate.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Stryker's globs as this file uses them: `*` within a folder, `**` across folders, `{a,b}` either. */
function matcher(glob) {
    const source = glob.replace(/[.+^$()|[\]\\]/g, '\\$&').replace(/\{([^}]*)\}/g, (_, list) => '(' + list.split(',').join('|') + ')').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*');
    return new RegExp('^' + source + '$');
}

/** The modules a group mutates: its globs, less its `!` globs. */
function mutatedBy(group, modules) {
    const take = group.mutate.filter((glob) => !glob.startsWith('!')).map(matcher);
    const leave = group.mutate.filter((glob) => glob.startsWith('!')).map((glob) => matcher(glob.slice(1)));
    return modules.filter((file) => take.some((re) => re.test(file)) && !leave.some((re) => re.test(file)));
}

/** Modules with nothing to mutate: src/shared.mjs only re-exports the site's modules, which are mutation-tested in the site. */
const NOTHING_TO_MUTATE = ['src/shared.mjs'];
const modules = readdirSync(ROOT + 'src', { recursive: true }).map((file) => 'src/' + String(file).replace(/\\/g, '/')).filter((file) => file.endsWith('.mjs') && !file.startsWith('src/site/') && !NOTHING_TO_MUTATE.includes(file));

test('the matcher reads the globs as Stryker does', () => {
    assert.ok(matcher('src/core/*.mjs').test('src/core/output.mjs'));
    assert.ok(!matcher('src/core/*.mjs').test('src/core/x/output.mjs'));
    assert.ok(matcher('src/commands/{secrets,secret-run}.mjs').test('src/commands/secret-run.mjs'));
    assert.ok(!matcher('src/commands/{secrets,secret-run}.mjs').test('src/commands/search.mjs'));
});

test('every module is mutated by exactly one group', () => {
    const groupsOf = new Map(modules.map((file) => [file, []]));
    for (const [name, group] of Object.entries(GROUPS)) for (const file of mutatedBy(group, modules)) groupsOf.get(file).push(name);
    const wrong = [...groupsOf].filter(([, names]) => names.length !== 1).map(([file, names]) => file + ': ' + (names.join(', ') || 'none'));
    assert.deepEqual(wrong, []);
});

test('what is left out has nothing to mutate', () => {
    for (const file of NOTHING_TO_MUTATE) assert.match(readFileSync(ROOT + file, 'utf8').replace(/\/\*\*[\s\S]*?\*\//g, '').trim(), /^(export \{[^}]*\} from '[^']+';\s*)+$/, file + ' only re-exports');
});

test('the secrets group runs the tests of the secret commands', () => {
    assert.deepEqual(mutatedBy(GROUPS.secrets, modules).sort(), ['src/commands/secret-run.mjs', 'src/commands/secrets.mjs', 'src/core/mask-stream.mjs']);
    for (const name of ['mask-stream', 'secret-run', 'secrets']) assert.ok(GROUPS.secrets.tests.includes(name), name);
});
