/**
 * `markest secret run` (cli/commands/secret-run) and its masker (cli/core/mask-stream)
 * against the fake site: a usage error fetches nothing; an approved value reaches
 * the child's environment and nowhere else; the child's output is masked; a
 * sealed secret is opened with the kept key; an approval is asked for, waited
 * for or timed out; a refusal runs nothing and a secret already handed over
 * is said to be spent.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough, Readable } from 'node:stream';
import { startFakeMarkest } from './support/fake-markest.mjs';
import { freshHome, homeEnv, KEY, TEST_ENV, testKeyring } from './support/cli-harness.mjs';
import { main } from '../src/main.mjs';
import { mappingsFrom, parseRun, RUN_USAGE } from '../src/commands/secret-run.mjs';
import { newKey, sealAll } from '../src/sealed/sealing.mjs';
import { createMasker, maskStream, maskText, patternsFor } from '../src/core/mask-stream.mjs';

const ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const VALUE = 'sk_' + 'live_Tr0ub4dor&3-not-a-real-key';
const OTHER = 'whsec_another/secret+value=1234';
const base = (name) => '/api/v1/pastes/' + ID + '/secrets/' + encodeURIComponent(name) + '/use';
const reply = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
};
const approved = (value) => ({ paste_id: ID, status: 'approved', reference: 'r', label: 'l', path: 'env.md', value });
const needs = (url) => ({ paste_id: ID, status: 'approval_required', approval_url: url });

/** The next POST of the secret answered; a list answers one POST each, in order. */
function answers(site, name, ...list) {
    for (const [status, body] of list) site.answerOnce((one) => one.method === 'POST' && one.path === base(name), (req, res) => reply(res, status, body));
}
const posts = (site) => site.requests.filter((one) => one.method === 'POST');

/** A child process that prints `out` and `err` chunks (strings or buffers), then ends with `code`. */
function fakeChild({ out = [], err = [], code = 0, signal = null, error = null } = {}) {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    setImmediate(async () => {
        if (error) return child.emit('error', error);
        for (const chunk of out) { child.stdout.write(Buffer.from(chunk)); await new Promise((r) => setImmediate(r)); }
        for (const chunk of err) { child.stderr.write(Buffer.from(chunk)); await new Promise((r) => setImmediate(r)); }
        child.stdout.end();
        child.stderr.end();
        child.emit('close', signal ? null : code, signal);
    });
    return child;
}

/** The site's address given before any --, so it is never taken for the child's argument. */
const withUrl = (argv, url) => {
    const at = argv.indexOf('--');
    return at < 0 ? [...argv, '--url', url] : [...argv.slice(0, at), '--url', url, ...argv.slice(at)];
};

/** A run of the tool with a spawn that records its calls, and a clock that only moves when it sleeps. */
async function drive(site, home, argv, { child = {}, env = {}, stdin, spawn, sleep, pollMs, pollTimeoutMs } = {}) {
    let stdout = '';
    let stderr = '';
    const spawned = [];
    const sleeps = [];
    let clock = 1000;
    const code = await main(withUrl(argv, site.url), {
        env: { ...TEST_ENV, MARKEST_API_KEY: KEY, ...homeEnv(home), KEPT_VARIABLE: 'kept', ...env },
        stdout: { write: (t) => { stdout += t; } },
        stderr: { write: (t) => { stderr += t; } },
        stdin: stdin ?? Readable.from([]),
        spawn: (command, args, options) => { spawned.push({ command, args, options }); return spawn ? spawn(command, args, options) : fakeChild(child); },
        sleep: async (ms) => { sleeps.push(ms); clock += ms; if (sleep) await sleep(ms); },
        now: () => clock,
        pollMs, pollTimeoutMs,
    });
    return { code, stdout, stderr, spawned, sleeps };
}

async function withSite(body) {
    const site = await startFakeMarkest();
    const home = await freshHome();
    try {
        await body(site, home);
    } finally {
        await site.close();
    }
}

const absent = (out, ...values) => {
    for (const value of values) for (const text of [out.stdout, out.stderr]) assert.ok(!text.includes(value), 'a value was printed: ' + text);
};

test('usage errors exit 2 before anything is fetched or started', async () => {
    await withSite(async (site, home) => {
        for (const [argv, said] of [
            [['run', ID, '--env', 'A=Stripe key'], /after --/],
            [['run', ID, '--env', 'A=Stripe key', '--'], /after --/],
            [['run', ID, '--', 'echo'], /Say which secrets/],
            [['run', ID, '--env', 'NOEQUALS', '--', 'echo'], /VAR>=<secret name/],
            [['run', ID, '--env', 'A=', '--', 'echo'], /VAR>=<secret name/],
            [['run', ID, '--env', '1A=x', '--', 'echo'], /not a variable name/],
            [['run', ID, '--env', 'A-B=x', '--', 'echo'], /not a variable name/],
            [['run', ID, '--env', 'A=x', '--env', 'A=y', '--', 'echo'], /given twice/],
            [['run', '--env', 'A=x', '--', 'echo'], /Name the artifact/],
            [['run', 'not-an-id', '--env', 'A=x', '--', 'echo'], /not an artifact/],
            [['run', ID, 'extra', '--env', 'A=x', '--', 'echo'], /Too many arguments/],
            [['run', ID, '--env', 'A=x', '--json', '--', 'echo'], /--json has no meaning/],
            [['run', ID, '--env', 'A=x', '--sealed', '--', 'echo'], /no --file or --sealed/],
            [['list', ID, '--wait'], /--wait belongs to run/],
            [['set', ID, 'x', '--', 'echo'], /Nothing is given after --/],
        ]) {
            const out = await drive(site, home, ['secret', ...argv]);
            assert.equal(out.code, 2, argv.join(' '));
            assert.match(out.stderr, said, argv.join(' '));
            assert.equal(out.spawned.length, 0);
        }
        assert.equal(site.requests.length, 0, 'nothing was requested');
    });
});

test('an approved value reaches the child\'s environment beside the existing one; command and arguments pass through; its exit code is returned; the value is never printed', async () => {
    await withSite(async (site, home) => {
        answers(site, 'Stripe key', [200, approved(VALUE)]);
        answers(site, 'Webhook', [200, approved(OTHER)]);
        const out = await drive(site, home, ['secret', 'run', ID, '--env', 'STRIPE_KEY=Stripe key', '--env', 'HOOK=Webhook', '--', 'npm', 'run', '--flag', 'a b', '--url', 'x'], { child: { out: ['deployed with ' + VALUE + '\n'], err: ['hook ' + OTHER + '\n'], code: 7 } });
        assert.equal(out.code, 7);
        assert.equal(out.spawned.length, 1);
        const { command, args, options } = out.spawned[0];
        assert.equal(command, 'npm');
        assert.deepEqual(args, ['run', '--flag', 'a b', '--url', 'x'], 'after -- nothing is read as the tool\'s own');
        assert.equal(options.env.STRIPE_KEY, VALUE);
        assert.equal(options.env.HOOK, OTHER);
        assert.equal(options.env.KEPT_VARIABLE, 'kept', 'the current environment is kept');
        assert.equal(options.shell, false);
        assert.deepEqual(options.stdio, ['inherit', 'pipe', 'pipe']);
        assert.equal(out.stdout, 'deployed with [secret]\n');
        assert.equal(out.stderr, 'hook [secret]\n');
        absent(out, VALUE, OTHER);
        assert.equal(posts(site).length, 2);
        assert.equal(posts(site)[0].path, base('Stripe key'), 'the name is URL-encoded');
        assert.equal(posts(site)[0].bytes.length, 0, 'no body');
    });
});

test('the child is really started, with the value in its environment, and a signal is exit 1', async () => {
    await withSite(async (site, home) => {
        answers(site, 'Stripe key', [200, approved(VALUE)]);
        let stdout = '';
        let stderr = '';
        const code = await main(['secret', 'run', ID, '--env', 'V=Stripe key', '--url', site.url, '--', process.execPath, '-e', 'process.stdout.write("got:" + process.env.V + ":" + process.env.KEPT_VARIABLE); process.exit(5)'], {
            env: { ...TEST_ENV, ...process.env, MARKEST_API_KEY: KEY, ...homeEnv(home), KEPT_VARIABLE: 'kept' },
            stdout: { write: (t) => { stdout += t; } }, stderr: { write: (t) => { stderr += t; } }, stdin: Readable.from([]),
        });
        assert.equal(code, 5, stderr);
        assert.equal(stdout, 'got:[secret]:kept');
        absent({ stdout, stderr }, VALUE);
    });
});

test('a program that cannot be started, or that a signal ends, is exit 1 and says so, without the value', async () => {
    await withSite(async (site, home) => {
        answers(site, 'Stripe key', [200, approved(VALUE)]);
        const missing = await drive(site, home, ['secret', 'run', ID, '--env', 'V=Stripe key', '--', 'nope-' + VALUE], { child: { error: Object.assign(new Error('spawn nope-' + VALUE + ' ENOENT'), { code: 'ENOENT' }) } });
        assert.equal(missing.code, 1);
        assert.match(missing.stderr, /no such program/);
        assert.match(missing.stderr, /sh -c/);
        absent(missing, VALUE);
        answers(site, 'Stripe key', [200, approved(VALUE)]);
        const killed = await drive(site, home, ['secret', 'run', ID, '--env', 'V=Stripe key', '--', 'x'], { child: { signal: 'SIGTERM' } });
        assert.equal(killed.code, 1);
        assert.match(killed.stderr, /ended by the signal SIGTERM/);
    });
});

test('a short value is left unmasked, with one note', async () => {
    await withSite(async (site, home) => {
        answers(site, 'Pin', [200, approved('123')]);
        answers(site, 'Stripe key', [200, approved(VALUE)]);
        const out = await drive(site, home, ['secret', 'run', ID, '--env', 'PIN=Pin', '--env', 'V=Stripe key', '--', 'x'], { child: { out: ['pin 123 and ' + VALUE] } });
        assert.equal(out.code, 0);
        assert.equal(out.stdout, 'pin 123 and [secret]');
        assert.equal(out.stderr.match(/too short to mask/g).length, 1);
        assert.match(out.stderr, /PIN is too short to mask/);
        assert.equal(out.spawned[0].options.env.PIN, '123');
    });
});

test('the child\'s output is masked: a value split across chunks, multi-line, base64, URL-encoded, and multi-byte text split across chunks', async () => {
    await withSite(async (site, home) => {
        const multi = 'line-one-of-the-key\nshort\nline-three-of-the-key';
        const odd = 'pässwörd-€-ünï-key';
        answers(site, 'Stripe key', [200, approved(VALUE)]);
        answers(site, 'Multi', [200, approved(multi)]);
        answers(site, 'Odd', [200, approved(odd)]);
        const b64 = Buffer.from(VALUE).toString('base64');
        const url = encodeURIComponent(VALUE);
        const half = Math.floor(VALUE.length / 2);
        const out = await drive(site, home, ['secret', 'run', ID, '--env', 'A=Stripe key', '--env', 'M=Multi', '--env', 'O=Odd', '--', 'x'], {
            child: {
                out: [
                    'x ' + VALUE.slice(0, half), VALUE.slice(half) + ' y\n',
                    'b64 ' + b64 + ' url ' + url + '\n',
                    multi + '\nline-three-of-the-key alone, short stays\n',
                    'héllo € and ' + odd + '\n',
                ],
                err: ['err ' + VALUE + '\n'],
            },
        });
        assert.equal(out.code, 0, out.stderr);
        assert.equal(out.stdout, ['x [secret] y', 'b64 [secret] url [secret]', '[secret]', '[secret] alone, short stays', 'héllo € and [secret]', ''].join('\n'));
        assert.equal(out.stderr, 'err [secret]\n');
        absent(out, VALUE, b64, url, 'line-one-of-the-key', odd);
    });
});

test('a multi-byte character cut between two chunks is whole in the output', async () => {
    const written = [];
    const stream = new PassThrough();
    const done = maskStream(stream, patternsFor([VALUE]).patterns, (t) => written.push(t));
    const bytes = Buffer.from('a€b ' + VALUE + ' é');
    for (let i = 0; i < bytes.length; i += 2) stream.write(bytes.subarray(i, i + 2));
    stream.end();
    await done;
    assert.equal(written.join(''), 'a€b [secret] é');
});

test('maskText and patternsFor: forms, short values, lines, overlaps', () => {
    const { patterns, short } = patternsFor(['abc', VALUE, 'a b&c=d/e?f']);
    assert.deepEqual(short, [0]);
    assert.ok(patterns.includes(VALUE));
    assert.ok(patterns.includes(Buffer.from(VALUE).toString('base64')));
    assert.ok(patterns.includes(encodeURIComponent('a b&c=d/e?f')));
    assert.ok(!patterns.includes('abc'));
    // A value that encodes to itself is one pattern
    assert.equal(patternsFor(['plainvalue']).patterns.filter((one) => one === 'plainvalue').length, 1);
    assert.equal(maskText('x ' + VALUE + VALUE + ' y', patterns), 'x [secret][secret] y');
    assert.equal(maskText('nothing here', patterns), 'nothing here');
    assert.equal(maskText('anything', []), 'anything');
    // Regular-expression characters in a value are not special
    assert.equal(maskText('see (a.b*c) now', patternsFor(['(a.b*c)']).patterns), 'see [secret] now');
    // Lines of a multi-line value: 8 or more characters only; CRLF too
    const lines = patternsFor(['12345678\r\nshort\r\nabcdefgh']).patterns;
    assert.equal(maskText('12345678 short abcdefgh', lines), '[secret] short [secret]');
    // The longer pattern wins where one holds the other
    assert.equal(maskText('prefix-secret-long', patternsFor(['prefix-secret', 'prefix-secret-long']).patterns), '[secret]');
});

test('createMasker holds back at most the longest pattern minus one, finds a value split at any point, and flushes at the end', () => {
    const { patterns } = patternsFor([VALUE]);
    const longest = Math.max(...patterns.map((one) => one.length));
    const text = 'start ' + VALUE + ' middle ' + Buffer.from(VALUE).toString('base64') + ' end';
    for (let cut = 0; cut <= text.length; cut++) {
        const written = [];
        const masker = createMasker(patterns, (t) => written.push(t));
        masker.push(text.slice(0, cut));
        masker.push(text.slice(cut));
        assert.ok(text.length - cut >= 0);
        masker.end();
        assert.equal(written.join(''), 'start [secret] middle [secret] end', 'cut at ' + cut);
    }
    const written = [];
    const masker = createMasker(patterns, (t) => written.push(t));
    masker.push('x'.repeat(100));
    assert.equal(written.join('').length, 100 - (longest - 1), 'all but longest - 1 written at once');
    masker.end();
    assert.equal(written.join(''), 'x'.repeat(100), 'the rest at the end');
    // Not holding anything with nothing to hide
    const plain = [];
    const none = createMasker([], (t) => plain.push(t));
    none.push('abc');
    none.push('');
    none.end();
    assert.deepEqual(plain, ['abc']);
    // A surrogate pair is not cut in two
    const emoji = [];
    const pairs = createMasker(['secret-value'], (t) => emoji.push(t));
    pairs.push('😀'.repeat(30));
    for (const piece of emoji) assert.ok(!/[\ud800-\udbff]$/.test(piece));
    pairs.end();
    assert.equal(emoji.join(''), '😀'.repeat(30));
});

test('maskStream ends on an error of the stream and takes a string chunk', async () => {
    const written = [];
    const stream = new PassThrough({ encoding: 'utf8' });
    const done = maskStream(stream, ['abcdef'], (t) => written.push(t));
    stream.write('one abcdef two');
    stream.destroy(new Error('gone'));
    await done;
    assert.equal(written.join(''), 'one [secret] two');
});

test('a sealed secret is opened with the key this machine keeps', async () => {
    await withSite(async (site, home) => {
        const key = (await newKey()).text;
        await testKeyring(home).remember(site.url, ID, key);
        const [sealed] = await sealAll(key, [{ path: '', contentType: 'secret', content: VALUE }]);
        assert.match(sealed.content, /^MKSEAL1:/);
        answers(site, 'Stripe key', [200, { paste_id: ID, status: 'sealed', reference: 'r', label: 'l', path: 'env.md', envelope: sealed.content }]);
        const out = await drive(site, home, ['secret', 'run', ID, '--env', 'V=Stripe key', '--', 'x'], { child: { out: ['v=' + VALUE] } });
        assert.equal(out.code, 0, out.stderr);
        assert.equal(out.spawned[0].options.env.V, VALUE);
        assert.equal(out.stdout, 'v=[secret]');
        absent(out, VALUE, sealed.content, key);
    });
});

test('a sealed secret with no kept key, or the wrong one, is refused: the secret is named, no envelope and no key is printed', async () => {
    await withSite(async (site, home) => {
        const key = (await newKey()).text;
        const [sealed] = await sealAll(key, [{ path: '', contentType: 'secret', content: VALUE }]);
        const envelope = { paste_id: ID, status: 'sealed', envelope: sealed.content };
        answers(site, 'Stripe key', [200, envelope]);
        const none = await drive(site, home, ['secret', 'run', ID, '--env', 'V=Stripe key', '--', 'x']);
        assert.equal(none.code, 1);
        assert.match(none.stderr, /"Stripe key" is sealed end to end, and this machine holds no key/);
        assert.match(none.stderr, /markest keys --add/);
        assert.equal(none.spawned.length, 0);
        absent(none, VALUE, sealed.content, key);

        const wrong = (await newKey()).text;
        await testKeyring(home).remember(site.url, ID, wrong);
        answers(site, 'Stripe key', [200, envelope]);
        const bad = await drive(site, home, ['secret', 'run', ID, '--env', 'V=Stripe key', '--', 'x']);
        assert.equal(bad.code, 1);
        assert.match(bad.stderr, /does not open the secret "Stripe key"/);
        assert.equal(bad.spawned.length, 0);
        absent(bad, VALUE, sealed.content, key, wrong);

        answers(site, 'Stripe key', [200, { paste_id: ID, status: 'approved' }]);
        const empty = await drive(site, home, ['secret', 'run', ID, '--env', 'V=Stripe key', '--', 'x']);
        assert.equal(empty.code, 1);
        assert.match(empty.stderr, /held no value/);
    });
});

test('approval needed without --wait: nothing is run, every link is printed, exit 3', async () => {
    await withSite(async (site, home) => {
        answers(site, 'Stripe key', [202, needs('https://marke.st/approve/one')]);
        answers(site, 'Webhook', [202, needs('https://marke.st/approve/two')]);
        const out = await drive(site, home, ['secret', 'run', ID, '--env', 'A=Stripe key', '--env', 'B=Webhook', '--', 'x']);
        assert.equal(out.code, 3);
        assert.equal(out.spawned.length, 0);
        assert.equal(out.stdout, '');
        assert.match(out.stderr, /"Stripe key" needs the person's approval: https:\/\/marke\.st\/approve\/one/);
        assert.match(out.stderr, /"Webhook" needs the person's approval: https:\/\/marke\.st\/approve\/two/);
        assert.match(out.stderr, /run the same command again/);
        assert.equal(out.sleeps.length, 0, 'no waiting');
        assert.doesNotMatch(out.stderr, /spent/);
    });
});

test('--wait asks again every 3 seconds until approved, then runs', async () => {
    await withSite(async (site, home) => {
        answers(site, 'Stripe key', [202, needs('https://marke.st/approve/one')], [202, needs('https://marke.st/approve/one')], [200, approved(VALUE)]);
        const out = await drive(site, home, ['secret', 'run', ID, '--env', 'V=Stripe key', '--wait', '--', 'x'], { child: { out: [VALUE] } });
        assert.equal(out.code, 0, out.stderr);
        assert.deepEqual(out.sleeps, [3000, 3000]);
        assert.equal(posts(site).length, 3);
        assert.equal(out.stderr.match(/approve\/one/g).length, 1, 'the link is said once');
        assert.equal(out.spawned[0].options.env.V, VALUE);
        assert.equal(out.stdout, '[secret]');
    });
});

test('--wait that is not answered in 5 minutes is exit 3 and runs nothing', async () => {
    await withSite(async (site, home) => {
        for (let i = 0; i < 200; i++) answers(site, 'Stripe key', [202, needs('https://marke.st/approve/one')]);
        const out = await drive(site, home, ['secret', 'run', ID, '--env', 'V=Stripe key', '--wait', '--', 'x']);
        assert.equal(out.code, 3);
        assert.equal(out.spawned.length, 0);
        assert.equal(out.sleeps.length, 100, '5 minutes of 3 seconds');
        assert.match(out.stderr, /came within 5 minutes/);
    });
});

test('a refusal - 401, 403, 404 or 409 - runs nothing, exits 1, says the site\'s words and never a value', async () => {
    await withSite(async (site, home) => {
        for (const [status, error] of [[401, 'Sign in'], [403, 'Closed to agents and scripts'], [404, 'No such secret'], [409, 'Several secrets share that name']]) {
            answers(site, 'Stripe key', [status, { error }]);
            const out = await drive(site, home, ['secret', 'run', ID, '--env', 'V=Stripe key', '--', 'x']);
            assert.equal(out.code, 1, String(status));
            assert.match(out.stderr, new RegExp(error), String(status));
            assert.equal(out.spawned.length, 0);
            assert.doesNotMatch(out.stderr, /spent/, 'nothing was handed over');
            absent(out, VALUE);
        }
    });
});

test('when the second of two secrets fails, the child is not started and the spent note is printed, without the value', async () => {
    await withSite(async (site, home) => {
        answers(site, 'Stripe key', [200, approved(VALUE)]);
        answers(site, 'Webhook', [404, { error: 'No such secret ' + VALUE }]);
        const out = await drive(site, home, ['secret', 'run', ID, '--env', 'A=Stripe key', '--env', 'B=Webhook', '--', 'x']);
        assert.equal(out.code, 1);
        assert.equal(out.spawned.length, 0);
        assert.match(out.stderr, /No such secret/);
        assert.match(out.stderr, /Nothing was run\. 1 secret already handed over in this run \("Stripe key"\) has been spent and will need approving again/);
        absent(out, VALUE);

        answers(site, 'Stripe key', [200, approved(VALUE)]);
        answers(site, 'Webhook', [202, needs('https://marke.st/approve/two')]);
        const waiting = await drive(site, home, ['secret', 'run', ID, '--env', 'A=Stripe key', '--env', 'B=Webhook', '--', 'x']);
        assert.equal(waiting.code, 3);
        assert.equal(waiting.spawned.length, 0);
        assert.match(waiting.stderr, /approve\/two/);
        assert.match(waiting.stderr, /has been spent/);
        absent(waiting, VALUE);
    });
});

test('a lost connection is exit 1 and run nothing', async () => {
    await withSite(async (site, home) => {
        site.answerOnce((one) => one.method === 'POST', (req) => req.socket.destroy());
        const out = await drive(site, home, ['secret', 'run', ID, '--env', 'V=Stripe key', '--', 'x']);
        assert.equal(out.code, 1);
        assert.match(out.stderr, /connection to the site was lost/);
        assert.equal(out.spawned.length, 0);
    });
});

/** What a usage error prints, whole. */
const asked = (message) => 'markest: ' + message + '\nRun markest --help for the commands.\n';
const RUN = 'markest secret run <artifact> --env <VAR>=<secret name> [--env ...] [--wait] -- <command> [args...]';
const SPENT_ONE = 'markest: Nothing was run. 1 secret already handed over in this run ("Stripe key") has been spent and will need approving again.\n';
const NOT_THROUGH_A_SHELL = '. The command is run directly, not through a shell: for a shell script or a Windows .cmd shim use sh -c \'...\' or cmd /c ....\n';

test('each usage error says exactly what is wrong, with the usage where it helps', async () => {
    assert.equal(RUN_USAGE, RUN);
    await withSite(async (site, home) => {
        for (const [argv, said] of [
            [['run', ID, '--env', 'A=x'], 'Give the command to run after --: ' + RUN],
            [['run', ID, '--env', 'A=x', '--'], 'Give the command to run after --: ' + RUN],
            [['run', ID, '--', 'echo'], 'Say which secrets to use: --env <VAR>=<secret name>. ' + RUN],
            [['run', ID, '--env', 'NOEQUALS', '--', 'echo'], '--env takes <VAR>=<secret name>; "NOEQUALS" is not that'],
            [['run', ID, '--env', 'A=', '--', 'echo'], '--env takes <VAR>=<secret name>; "A=" is not that'],
            [['run', ID, '--env', 'A=x', '--env', 'B\u001b[31m', '--', 'echo'], '--env takes <VAR>=<secret name>; "B[31m" is not that'],
            [['run', ID, '--env', '=x', '--', 'echo'], '"" is not a variable name (letters, digits and _, not starting with a digit)'],
            [['run', ID, '--env', '1A=x', '--', 'echo'], '"1A" is not a variable name (letters, digits and _, not starting with a digit)'],
            [['run', ID, '--env', 'A B=x', '--', 'echo'], '"A B" is not a variable name (letters, digits and _, not starting with a digit)'],
            [['run', ID, '--env', 'A=x', '--env', 'B=y', '--env', 'A=z', '--', 'echo'], 'The variable A is given twice'],
            [['run', ID, '--env', 'A=x', '--file', 'value.txt', '--', 'echo'], 'run takes no --file or --sealed: ' + RUN],
            [['run', ID, '--env', 'A=x', '--sealed', '--', 'echo'], 'run takes no --file or --sealed: ' + RUN],
            [['run', ID, '--env', 'A=x', '--json', '--', 'echo'], '--json has no meaning for secret run: the command\'s own output is what is shown'],
            [['run', '--env', 'A=x', '--', 'echo'], 'Name the artifact: markest secret run <artifact> --env <VAR>=<name> -- <command>'],
            [['run', ID, 'extra', '--env', 'A=x', '--', 'echo'], 'Too many arguments: markest secret run <artifact> --env <VAR>=<name> -- <command>'],
            [['list', ID, '--wait'], '--wait belongs to run: ' + RUN],
            [['set', ID, 'x', '--', 'echo'], 'Nothing is given after -- here; it is for the command run by secret run'],
            // "run" after the dashes is the command's, not this tool's action
            [['--', 'run'], 'Nothing is given after -- here; it is for the command run by secret run'],
            [['--', 'run', ID, '--env', 'A=x'], 'Nothing is given after -- here; it is for the command run by secret run'],
        ]) {
            const out = await drive(site, home, ['secret', ...argv]);
            assert.equal(out.code, 2, argv.join(' '));
            assert.equal(out.stderr, asked(said), argv.join(' '));
            assert.equal(out.stdout, '');
            assert.equal(out.spawned.length, 0);
        }
        assert.equal(site.requests.length, 0, 'nothing was requested');
    });
});

test('mappingsFrom and parseRun: what was asked, read exactly', () => {
    assert.deepEqual(mappingsFrom(['A=x', '_b9=Stripe key', 'C=a=b=', 'D= ']), { mappings: [{ variable: 'A', name: 'x' }, { variable: '_b9', name: 'Stripe key' }, { variable: 'C', name: 'a=b=' }, { variable: 'D', name: ' ' }] });
    assert.deepEqual(mappingsFrom([]), { usageError: 'Say which secrets to use: --env <VAR>=<secret name>. ' + RUN });
    assert.deepEqual(mappingsFrom(['']), { usageError: '--env takes <VAR>=<secret name>; "" is not that' });
    assert.deepEqual(mappingsFrom(['=']), { usageError: '--env takes <VAR>=<secret name>; "=" is not that' });
    assert.deepEqual(mappingsFrom(['A=x', 'a=y']), { mappings: [{ variable: 'A', name: 'x' }, { variable: 'a', name: 'y' }] }, 'names differing in case are two variables');
    const named = (references) => (references.length === 1 ? { ids: references } : { usageError: 'named ' + references.length });
    assert.deepEqual(parseRun({ env: ['A=x'], wait: true }, ['run', ID, 'npm', 'test', '--', 'x'], ['npm', 'test', '--', 'x'], named),
        { action: 'run', ids: [ID], mappings: [{ variable: 'A', name: 'x' }], wait: true, command: 'npm', args: ['test', '--', 'x'] });
    assert.equal(parseRun({ env: ['A=x'] }, ['run', ID, 'npm'], ['npm'], named).wait, false);
    for (const none of [null, undefined, []]) {
        assert.deepEqual(parseRun({ env: ['A=x'] }, ['run', ID], none, named), { usageError: 'Give the command to run after --: ' + RUN });
    }
    assert.deepEqual(parseRun({ env: ['A=x'] }, ['run', 'echo'], ['echo'], named), { usageError: 'named 0' });
    assert.deepEqual(parseRun({}, ['run', ID, 'echo'], ['echo'], named), { usageError: 'Say which secrets to use: --env <VAR>=<secret name>. ' + RUN });
});

test('a secret name that holds "=" is asked for whole, and its value reaches the variable', async () => {
    await withSite(async (site, home) => {
        answers(site, 'a=b=c', [200, approved(VALUE)]);
        const out = await drive(site, home, ['secret', 'run', ID, '--env', 'V=a=b=c', '--', 'x'], { child: { code: 0 } });
        assert.equal(out.code, 0, out.stderr);
        assert.equal(posts(site)[0].path, base('a=b=c'));
        assert.equal(out.spawned[0].options.env.V, VALUE);
        assert.equal(out.stderr, '');
    });
});

test('an answer is read as sealed by its status or by its envelope, either alone', async () => {
    await withSite(async (site, home) => {
        const key = (await newKey()).text;
        const [sealed] = await sealAll(key, [{ path: '', contentType: 'secret', content: VALUE }]);
        const run = ['secret', 'run', ID, '--env', 'V=Stripe key', '--', 'x'];
        const lacking = 'markest: The secret "Stripe key" is sealed end to end, and this machine holds no key that opens it. '
            + 'Keep the artifact\'s key with markest keys --add <the artifact\'s whole link, ending #key=...>.\n';
        const unopened = 'markest: The key this machine keeps for the artifact does not open the secret "Stripe key". It is another artifact\'s key, or the secret was changed.\n';

        // No key kept: said for a status of sealed with no envelope, and for an envelope under another status
        for (const body of [{ paste_id: ID, status: 'sealed' }, { paste_id: ID, status: 'approved', envelope: sealed.content }, { paste_id: ID, envelope: sealed.content }, { paste_id: ID, status: 'sealed', envelope: sealed.content, value: 'not-this-one' }]) {
            answers(site, 'Stripe key', [200, body]);
            const none = await drive(site, home, run);
            assert.equal(none.code, 1, JSON.stringify(body));
            assert.equal(none.stderr, lacking, JSON.stringify(body));
            assert.equal(none.stdout, '');
            assert.equal(none.spawned.length, 0);
        }

        await testKeyring(home).remember(site.url, ID, key);
        // The envelope alone, whatever the status says, is opened with the kept key; a value beside it is not what is used
        for (const body of [{ paste_id: ID, status: 'approved', envelope: sealed.content }, { paste_id: ID, envelope: sealed.content }, { paste_id: ID, status: 'sealed', envelope: sealed.content, value: 'not-this-one' }]) {
            answers(site, 'Stripe key', [200, body]);
            const out = await drive(site, home, run, { child: { out: ['v=' + VALUE], code: 0 } });
            assert.equal(out.code, 0, out.stderr);
            assert.equal(out.spawned[0].options.env.V, VALUE, JSON.stringify(body));
            assert.equal(out.stdout, 'v=[secret]');
            assert.equal(out.stderr, '');
        }
        // A status of sealed with nothing to open, or an envelope that is not one, runs nothing
        for (const body of [{ paste_id: ID, status: 'sealed' }, { paste_id: ID, status: 'sealed', envelope: null, value: VALUE }, { paste_id: ID, status: 'sealed', envelope: 'MKSEAL1:not-an-envelope' }, { paste_id: ID, envelope: '' }]) {
            answers(site, 'Stripe key', [200, body]);
            const bad = await drive(site, home, run);
            assert.equal(bad.code, 1, JSON.stringify(body));
            assert.equal(bad.stderr, unopened, JSON.stringify(body));
            assert.equal(bad.spawned.length, 0, JSON.stringify(body));
            absent(bad, VALUE, key);
        }
    });
});

test('an answer with no value, or one that is not text, runs nothing and says which secret', async () => {
    await withSite(async (site, home) => {
        for (const body of [{ paste_id: ID, status: 'approved' }, { paste_id: ID, status: 'approved', value: 12345678 }, { paste_id: ID, status: 'approved', value: null }, { paste_id: ID, status: 'approved', envelope: 5 }, null]) {
            answers(site, 'Stripe\u0007 key', [200, body]);
            const out = await drive(site, home, ['secret', 'run', ID, '--env', 'V=Stripe\u0007 key', '--', 'x']);
            assert.equal(out.code, 1, JSON.stringify(body));
            assert.equal(out.stderr, 'markest: The site\'s answer for the secret "Stripe key" held no value.\n', JSON.stringify(body));
            assert.equal(out.stdout, '');
            assert.equal(out.spawned.length, 0);
        }
    });
});

test('approval needed: the links, then what to do, word for word - one or several, with a secret already spent or not', async () => {
    await withSite(async (site, home) => {
        answers(site, 'Stripe key', [202, needs('https://marke.st/approve/one')]);
        const one = await drive(site, home, ['secret', 'run', ID, '--env', 'A=Stripe key', '--', 'x']);
        assert.equal(one.code, 3);
        assert.equal(one.stderr, 'markest: The secret "Stripe key" needs the person\'s approval: https://marke.st/approve/one\n'
            + 'markest: Approve it in the link above, then run the same command again (or add --wait to wait here).\n');
        assert.equal(one.stdout, '');
        assert.equal(one.spawned.length, 0);

        answers(site, 'Stripe key', [202, needs('https://marke.st/approve/one')]);
        answers(site, 'Webhook', [202, needs('https://marke.st/approve/two')]);
        const two = await drive(site, home, ['secret', 'run', ID, '--env', 'A=Stripe key', '--env', 'B=Webhook', '--', 'x']);
        assert.equal(two.code, 3);
        assert.equal(two.stderr, 'markest: The secret "Stripe key" needs the person\'s approval: https://marke.st/approve/one\n'
            + 'markest: The secret "Webhook" needs the person\'s approval: https://marke.st/approve/two\n'
            + 'markest: Approve them in the links above, then run the same command again (or add --wait to wait here).\n');

        // One handed over, one waiting: --wait is not offered, and the spent one is named
        answers(site, 'Stripe key', [200, approved(VALUE)]);
        answers(site, 'Webhook', [202, needs('https://marke.st/approve/two?' + VALUE)]);
        const spent = await drive(site, home, ['secret', 'run', ID, '--env', 'A=Stripe key', '--env', 'B=Webhook', '--', 'x']);
        assert.equal(spent.code, 3);
        assert.equal(spent.stderr, 'markest: The secret "Webhook" needs the person\'s approval: https://marke.st/approve/two?…\n'
            + 'markest: Approve it in the link above, then run the same command again.\n' + SPENT_ONE);
        assert.equal(spent.spawned.length, 0);

        // No link, or one that is not text
        for (const body of [{ paste_id: ID, status: 'approval_required' }, { paste_id: ID, status: 'approval_required', approval_url: 12345 }, { paste_id: ID, status: 'approval_required', approval_url: null }]) {
            answers(site, 'Stripe key', [202, body]);
            const none = await drive(site, home, ['secret', 'run', ID, '--env', 'A=Stripe key', '--', 'x']);
            assert.equal(none.code, 3);
            assert.equal(none.stderr, 'markest: The secret "Stripe key" needs the person\'s approval: (no link given)\n'
                + 'markest: Approve it in the link above, then run the same command again (or add --wait to wait here).\n', JSON.stringify(body));
        }
        // A link is printed without control characters
        answers(site, 'Stripe key', [202, needs('https://marke.st/\u001b[2Japprove')]);
        const escaped = await drive(site, home, ['secret', 'run', ID, '--env', 'A=Stripe key', '--', 'x']);
        assert.match(escaped.stderr, /^markest: The secret "Stripe key" needs the person's approval: https:\/\/marke\.st\/\[2Japprove\n/);
    });
});

test('a refusal after secrets were handed over says how many were spent and which, and never a value', async () => {
    await withSite(async (site, home) => {
        answers(site, 'Stripe key', [200, approved(VALUE)]);
        answers(site, 'Webhook', [200, approved(OTHER)]);
        answers(site, 'Third', [404, { error: 'No such secret ' + VALUE + ' nor ' + OTHER }]);
        const out = await drive(site, home, ['secret', 'run', ID, '--env', 'A=Stripe key', '--env', 'B=Webhook', '--env', 'C=Third', '--', 'x']);
        assert.equal(out.code, 1);
        assert.equal(out.stderr, 'markest: No such secret … nor …\n'
            + 'markest: Nothing was run. 2 secrets already handed over in this run ("Stripe key", "Webhook") have been spent and will need approving again.\n');
        assert.equal(out.stdout, '');
        assert.equal(out.spawned.length, 0);

        answers(site, 'Stripe key', [200, approved(VALUE)]);
        answers(site, 'Webhook', [403, { error: 'Closed to agents and scripts' }]);
        const one = await drive(site, home, ['secret', 'run', ID, '--env', 'A=Stripe key', '--env', 'B=Webhook', '--', 'x']);
        assert.equal(one.code, 1);
        assert.equal(one.stderr, 'markest: Closed to agents and scripts\n' + SPENT_ONE);

        // Nothing handed over: the refusal alone
        answers(site, 'Stripe key', [404, { error: 'No such secret' }]);
        const before = posts(site).length;
        const none = await drive(site, home, ['secret', 'run', ID, '--env', 'A=Stripe key', '--env', 'B=Webhook', '--', 'x']);
        assert.equal(none.code, 1);
        assert.equal(none.stderr, 'markest: No such secret\n');
        assert.deepEqual(posts(site).slice(before).map((one) => one.path), [base('Stripe key')], 'after a refusal no further secret is asked for');
    });
});

test('an empty value handed over is spent like any other and leaves what is said as it is', async () => {
    await withSite(async (site, home) => {
        answers(site, 'Empty', [200, approved('')]);
        answers(site, 'Webhook', [404, { error: 'No such secret' }]);
        const out = await drive(site, home, ['secret', 'run', ID, '--env', 'E=Empty', '--env', 'B=Webhook', '--', 'x']);
        assert.equal(out.code, 1);
        assert.equal(out.stderr, 'markest: No such secret\n'
            + 'markest: Nothing was run. 1 secret already handed over in this run ("Empty") has been spent and will need approving again.\n');

        answers(site, 'Empty', [200, approved('')]);
        const ran = await drive(site, home, ['secret', 'run', ID, '--env', 'E=Empty', '--', 'x'], { child: { out: ['plain output'], code: 0 } });
        assert.equal(ran.code, 0);
        assert.equal(ran.spawned[0].options.env.E, '');
        assert.equal(ran.stdout, 'plain output');
        assert.equal(ran.stderr, 'markest: E is too short to mask: it will show in the command\'s output if it prints it.\n');
    });
});

test('--wait that runs out says how long it waited, and that a secret already handed over was spent', async () => {
    await withSite(async (site, home) => {
        answers(site, 'Stripe key', [200, approved(VALUE)]);
        for (let i = 0; i < 200; i++) answers(site, 'Webhook', [202, needs('https://marke.st/approve/two')]);
        const out = await drive(site, home, ['secret', 'run', ID, '--env', 'A=Stripe key', '--env', 'B=Webhook', '--wait', '--', 'x']);
        assert.equal(out.code, 3);
        assert.equal(out.stderr, 'markest: The secret "Webhook" needs the person\'s approval: https://marke.st/approve/two\n'
            + 'markest: No approval of "Webhook" came within 5 minutes.\n' + SPENT_ONE);
        assert.equal(out.sleeps.length, 100);
        assert.equal(out.spawned.length, 0);
    });
    await withSite(async (site, home) => {
        for (let i = 0; i < 200; i++) answers(site, 'Stripe key', [202, needs('https://marke.st/approve/one')]);
        const out = await drive(site, home, ['secret', 'run', ID, '--env', 'A=Stripe key', '--wait', '--', 'x'], { pollMs: 1000, pollTimeoutMs: 120000 });
        assert.equal(out.code, 3);
        assert.deepEqual(out.sleeps, Array(120).fill(1000), 'a test\'s own interval and limit are kept');
        assert.equal(out.stderr, 'markest: The secret "Stripe key" needs the person\'s approval: https://marke.st/approve/one\n'
            + 'markest: No approval of "Stripe key" came within 2 minutes.\n');
    });
});

test('--wait really waits between asks when nothing stands in for the clock', async () => {
    await withSite(async (site, home) => {
        answers(site, 'Stripe key', [202, needs('https://marke.st/approve/one')], [202, needs('https://marke.st/approve/one')], [200, approved(VALUE)]);
        let stderr = '';
        const spawned = [];
        const started = Date.now();
        const code = await main(['secret', 'run', ID, '--env', 'V=Stripe key', '--wait', '--url', site.url, '--', 'x'], {
            env: { ...TEST_ENV, MARKEST_API_KEY: KEY, ...homeEnv(home) },
            stdout: { write: () => {} }, stderr: { write: (t) => { stderr += t; } }, stdin: Readable.from([]),
            spawn: (command, args, options) => { spawned.push(options.env.V); return fakeChild({ code: 0 }); },
            pollMs: 150,
        });
        const took = Date.now() - started;
        assert.equal(code, 0, stderr);
        assert.deepEqual(spawned, [VALUE]);
        assert.equal(posts(site).length, 3);
        assert.ok(took >= 280, 'two waits of 150 ms took ' + took + ' ms');
    });
});

test('whatever stops the wait - an error, a bare text, nothing at all - is said, exits 1 and names what was spent', async () => {
    await withSite(async (site, home) => {
        for (const [thrown, said] of [[new Error('the clock ' + VALUE + ' broke'), 'the clock … broke'], ['stopped as text', 'stopped as text'], [null, 'null'], [undefined, 'undefined'], [{ code: 'E_ODD' }, '[object Object]']]) {
            answers(site, 'Stripe key', [200, approved(VALUE)]);
            answers(site, 'Webhook', [202, needs('https://marke.st/approve/two')]);
            const out = await drive(site, home, ['secret', 'run', ID, '--env', 'A=Stripe key', '--env', 'B=Webhook', '--wait', '--', 'x'], { sleep: async () => { throw thrown; } });
            assert.equal(out.code, 1, said);
            assert.equal(out.stderr, 'markest: The secret "Webhook" needs the person\'s approval: https://marke.st/approve/two\nmarkest: ' + said + '\n' + SPENT_ONE);
            assert.equal(out.spawned.length, 0);
        }
    });
});

test('values too short to mask are named, one or several, in the words for each', async () => {
    await withSite(async (site, home) => {
        answers(site, 'Pin', [200, approved('123')]);
        answers(site, 'Stripe key', [200, approved(VALUE)]);
        const one = await drive(site, home, ['secret', 'run', ID, '--env', 'PIN=Pin', '--env', 'V=Stripe key', '--', 'x'], { child: { out: ['pin 123 and ' + VALUE], code: 0 } });
        assert.equal(one.code, 0);
        assert.equal(one.stderr, 'markest: PIN is too short to mask: it will show in the command\'s output if it prints it.\n');
        assert.equal(one.stdout, 'pin 123 and [secret]');

        answers(site, 'Pin', [200, approved('123')]);
        answers(site, 'Stripe key', [200, approved(VALUE)]);
        answers(site, 'Code', [200, approved('zz')]);
        const two = await drive(site, home, ['secret', 'run', ID, '--env', 'PIN=Pin', '--env', 'V=Stripe key', '--env', 'CODE=Code', '--', 'x'], { child: { out: ['123 zz ' + VALUE], code: 0 } });
        assert.equal(two.code, 0);
        assert.equal(two.stderr, 'markest: PIN, CODE are too short to mask: they will show in the command\'s output if it prints them.\n');
        assert.equal(two.stdout, '123 zz [secret]');

        // Four characters are masked, with no note
        answers(site, 'Pin', [200, approved('1234')]);
        const four = await drive(site, home, ['secret', 'run', ID, '--env', 'PIN=Pin', '--', 'x'], { child: { out: ['pin 1234'], code: 0 } });
        assert.equal(four.stderr, '');
        assert.equal(four.stdout, 'pin [secret]');
    });
});

test('a command that cannot be started says why, word for word, and how a shell is named', async () => {
    await withSite(async (site, home) => {
        const failing = (error) => ({ child: { error } });
        const run = (command) => ['secret', 'run', ID, '--env', 'V=Stripe key', '--', command];

        answers(site, 'Stripe key', [200, approved(VALUE)]);
        const missing = await drive(site, home, run('nope-' + VALUE), failing(Object.assign(new Error('spawn nope-' + VALUE + ' ENOENT'), { code: 'ENOENT' })));
        assert.equal(missing.code, 1);
        assert.equal(missing.stderr, 'markest: Could not run "nope-…": no such program' + NOT_THROUGH_A_SHELL);
        assert.equal(missing.stdout, '');

        answers(site, 'Stripe key', [200, approved(VALUE)]);
        const shim = await drive(site, home, run('npm.cmd'), failing(Object.assign(new Error('spawn EINVAL'), { code: 'EINVAL' })));
        assert.equal(shim.code, 1);
        assert.equal(shim.stderr, 'markest: Could not run "npm.cmd": not a program that starts without a shell' + NOT_THROUGH_A_SHELL);

        answers(site, 'Stripe key', [200, approved(VALUE)]);
        const denied = await drive(site, home, run('locked\u0007'), failing(Object.assign(new Error('spawn locked EACCES \u001b[1m' + VALUE), { code: 'EACCES' })));
        assert.equal(denied.code, 1);
        assert.equal(denied.stderr, 'markest: Could not run "locked": spawn locked EACCES [1m…' + NOT_THROUGH_A_SHELL);

        // A start that throws at once, as Windows does for a .cmd shim, is the same refusal
        answers(site, 'Stripe key', [200, approved(VALUE)]);
        const thrown = await drive(site, home, run('npm.cmd'), { spawn: () => { throw Object.assign(new Error('spawn EINVAL'), { code: 'EINVAL' }); } });
        assert.equal(thrown.code, 1);
        assert.equal(thrown.stderr, 'markest: Could not run "npm.cmd": not a program that starts without a shell' + NOT_THROUGH_A_SHELL);
        assert.equal(thrown.spawned.length, 1);
    });
});

test('a command ended by a signal says which, or that it is not known', async () => {
    await withSite(async (site, home) => {
        answers(site, 'Stripe key', [200, approved(VALUE)]);
        const killed = await drive(site, home, ['secret', 'run', ID, '--env', 'V=Stripe key', '--', 'x'], { child: { out: ['partial ' + VALUE], signal: 'SIGKILL' } });
        assert.equal(killed.code, 1);
        assert.equal(killed.stderr, 'markest: The command was ended by the signal SIGKILL.\n');
        assert.equal(killed.stdout, 'partial [secret]', 'what it printed before is still masked and shown');

        answers(site, 'Stripe key', [200, approved(VALUE)]);
        const unknown = await drive(site, home, ['secret', 'run', ID, '--env', 'V=Stripe key', '--', 'x'], { child: { code: null, signal: null } });
        assert.equal(unknown.code, 1);
        assert.equal(unknown.stderr, 'markest: The command was ended by the signal unknown.\n');
    });
});

test('a command with only one of its two outputs piped still runs, and the one it has is masked', async () => {
    await withSite(async (site, home) => {
        for (const [lacks, has, code] of [['stdout', 'stderr', 4], ['stderr', 'stdout', 6]]) {
            answers(site, 'Stripe key', [200, approved(VALUE)]);
            const out = await drive(site, home, ['secret', 'run', ID, '--env', 'V=Stripe key', '--', 'x'], {
                spawn: () => {
                    const child = new EventEmitter();
                    child[has] = new PassThrough();
                    child[lacks] = null;
                    setImmediate(() => {
                        child[has].end('said ' + VALUE);
                        child.emit('close', code, null);
                    });
                    return child;
                },
            });
            assert.equal(out.code, code, out.stderr);
            assert.equal(out[has], 'said [secret]');
            assert.equal(out[lacks], '');
        }
    });
});
