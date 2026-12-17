# Markest CLI

Markest from the command line: publish a folder as one artifact, read and manage your artifacts, and work with artifacts **encrypted end to end** — sealed on your machine, so the site only ever holds ciphertext. It also runs a small **MCP server** that gives an AI agent the same end-to-end tools.

```bash
markest login                              # sign in in your browser (or with a code, over SSH)
markest publish ./docs                     # prints the artifact's address
markest publish ./notes --sealed           # encrypted end to end; the address carries the key
markest read https://marke.st/p/01J…#key=… # opens it again, here
```

It needs Node 20.19 or later and has no dependencies. Install it from npm:

```bash
npm install -g markest-cli
```

or run one command without installing, with `npx markest-cli <command>`. It can also be installed from GitHub (`npm install -g github:techdyn/markest-cli`), or run from a checkout with `node bin/markest.mjs`, or `npm link` there to put `markest` on your PATH.

## Commands

| Command | |
|---|---|
| `login` | Sign in: in the browser, with a code (`--device`), or keep an API key (`--with-key`) |
| `logout` | End the sign-in on the site and forget it here |
| `status` | Which credential the commands use, and where it is kept |
| `publish <folder>` | Publish a folder as one artifact, or update one (`--update`); `--sealed` encrypts it end to end |
| `draft <file\|folder>` | Publish without an account: live for a day unless claimed |
| `read <artifact> [<path>]` | Print one document |
| `pull <artifact> <folder>` | Write every document into a folder |
| `list` | Your artifacts, filtered by words, folder, visibility or e-signing |
| `show <artifact>` | One artifact's settings and documents |
| `set <artifact>` | Its title, folder, tags, opening document, expiry, password, burning, versions, image copies |
| `visibility <v> <artifact>…` | Make artifacts public, unlisted or private |
| `delete <artifact>… --yes` | Delete artifacts for good |
| `images <artifact>` | List, add (`--add`) or remove (`--remove`) its images |
| `versions <artifact> [<n>]` | Its version history, one version, or a document as it was |
| `diff <artifact> <from> [<to>]` | What changed between versions; `--changes <n>` for what one version changed |
| `restore <artifact> <n>` | Bring back a version, or one document from it |
| `comments [<artifact>]` | Read comment threads, with the ids to answer them by |
| `reply <comment-id> <text>` | Answer a comment (`-` reads the text from stdin) |
| `resolve <comment-id>…` | Resolve threads, or `--reopen` them |
| `link <artifact>` | Its link; `--signed` for a private one; an encrypted one's carries its key |
| `collaborators <artifact>` | List, add or remove the people who may read it |
| `fork <artifact>…` | Copy artifacts into your account |
| `views <artifact>…` | How often they were read |
| `preview <artifact>` | The picture it shows where it is listed |
| `grep <pattern>` | Search your artifacts' documents |
| `secret list\|set\|run <artifact>` | Its secret slots: list them, fill one (`--sealed` seals the value here), or run a command with secrets in its environment |
| `site check\|import\|download` | Check or import a website made elsewhere as a private draft, or download one of your sites as a zip |
| `keys` | The keys of encrypted artifacts this machine keeps |
| `mcp` | Run the local MCP server for encrypted artifacts |
| `tools`, `call <tool>` | List and run any of the site's agent tools |

An artifact is named by its id or by any of its addresses. `markest help <command>` shows each command's options. Every command takes `--url <site>` (default `https://marke.st`, or `MARKEST_URL`) and `--json`, which prints one JSON object instead. A refusal is `{"error": …, "status": …}`; when `delete` or `pull` is refused partway, a second line says what was already done (`{"deleted": [...]}`) or what was refused (`{"refused": [...]}`). The `site` commands say more: see **Sites**.

**Which plan features they use.** `publish`, `draft`, `read`, `pull`, `list`, `show`, `set`, `visibility`, `delete`, `images`, `versions`, `secret`, `site check` and `site import` use the REST API, which your plan's API access opens. `diff`, `restore`, `comments`, `reply`, `resolve`, `link --signed`, `collaborators`, `fork`, `views`, `preview`, `grep`, `site download`, `tools` and `call` use the site's agent tools, which your plan's agent (MCP) access opens; the site says so when it does not.

## Signing in

`markest login` signs in with OAuth in your browser. On the site you choose what to allow, reading, writing or both, and the code comes back to a port on this machine.

Over SSH, or on a Linux with no display, or with `--device`, it shows a short code instead. You type it at `marke.st/oauth/device` on any device, signed in there. Enter a code only at marke.st, and only if you started the sign-in yourself.

The sign-in is kept in `sign-in.vault` in your settings folder, sealed as the keys are (see **Keys**). Its access token lasts an hour and is refreshed by itself. `markest logout` ends the sign-in on the site, so its tokens stop working everywhere, and forgets it here. You can also disconnect it from your account settings on marke.st.

Where there is no secure store, signing in is refused unless `--insecure-storage` keeps the sign-in in a file only your account can read. Every later save then says so.

**The order runs use.** Your sign-in comes first, then `MARKEST_API_KEY` (or `MARKEST_KEY`), then a key kept with `markest login --with-key < key.txt`. `MARKEST_AUTH=key` uses only a key, for instance a workspace's key while you are signed in. `MARKEST_AUTH=oauth` uses only the sign-in. `markest status` says which one is in use and where it is kept, and never shows it.

**An API key** is for a machine where no one signs in, such as CI or a container. It is read from the environment, never a flag, so it stays out of your shell history. Give it the permissions the commands need: `create_paste` to publish and change, `read_own` to read and update, `list_own` to list, `delete_own` to delete and prune.

No key or token is ever printed, and each is taken out of every message. `read` and `pull` need no credential for a public or unlisted artifact, or for a private one shared by a signed link. `draft` never sends one.

## Encrypted end to end

`publish --sealed` seals every document on your machine with a new key — AES-256-GCM, each document bound to its path and type, exactly as the site's own editor seals one in a browser — and sends only ciphertext. The address it prints carries the key after `#key=`, a part of a link no browser or tool ever sends to a server. Whoever has that link can read the artifact; the site cannot.

- It is never public, holds no images and keeps no version history. Its title, its documents' names and types, and its comments stay readable by the site.
- The key is kept on your machine (see **Keys** below), so `markest read <id>`, `markest pull <id>` and `markest publish <folder> --update <id>` need only its id. An update opens what is there, compares the texts and seals only what changed.
- Anyone can read it with its link: `markest read 'https://marke.st/p/01J…#key=…'` — no account needed. `--remember` keeps that key here too.
- `markest link <id>` prints the link that shares it, key and all.
- Lose the key and the artifact cannot be read by anyone, Markest included.

## Secrets

A markdown fence opened as ```` ```secret <name> ```` is a secret slot: it holds a credential the document needs, and no reader of the artifact sees its value.

```sh
markest secret list <artifact>                                  # names and states, never values
markest secret set <artifact> "Stripe key" --env STRIPE_KEY     # or --file <path>, or pipe it in
markest secret set <artifact> "Stripe key" --env STRIPE_KEY --sealed
markest secret run <artifact> --env STRIPE_KEY="Stripe key" -- ./deploy.sh
```

- `set` takes the value from an environment variable, a file or standard input, so it never appears in your shell history. With `--sealed` it is sealed on this machine with the key kept for the artifact, and the site only holds an envelope.
- `run` starts the command directly, never through a shell, with the secrets in its environment, and exits with its exit code. Its output passes through a masker that replaces each value, and its base64 and URL-encoded forms, with `[secret]`: a guard against showing one by accident, not against a program that sets out to reveal it.
- A slot that agents may only ask for waits for your approval with `--wait`.

## Sites

A website made elsewhere - a folder of HTML, CSS, scripts and images, or a zip of one - becomes a private draft site on Markest. Nothing these commands do publishes anything: a site is published by a person, in Markest, after reviewing the draft.

```bash
markest site check ./dist                                      # what importing it would do; nothing is made
markest site import ./dist --name "My site" --slug my-site     # make the draft, or print what needs approval
markest site import ./dist --name "My site" --slug my-site --accept <digest>
markest site download <site-id> --out site.zip                 # one of your sites as a zip (--live for the live one)
```

- `check` prints the report: a summary (pages, files, assets, bytes, renamed, redirects), then the issues grouped by category - what cannot be imported first - each with its count, what to do and its files.
- `import` checks first. A report with nothing to approve is imported at once, and the command prints the site's name, its id and its preview link. A report that needs approval is printed on stderr, the exact command that imports it as reviewed (the same command with `--accept <digest>`) is printed on stdout, and the command stops with exit code 3. Files that may hold secrets also need `--acknowledge-sensitive`.
- With `--accept` the same bytes are sent again with the reviewed report's digest. If the files, or what the site makes of them, changed since the review, the site answers with the report as it is now, and the command stops with exit code 3 again, printing the new digest.
- A create carries an idempotency key, by default made from the files, the name, the slug and the workspace, so the same command run again - after a timeout, say - returns the draft already made (`"replayed": true`) instead of a second one. `--idempotency-key` gives your own. The key is never printed.
- Other options of `import`: `--workspace <id>`, `--source-label <text>`, `--licence <text>` and `--format auto|static|markest-site` (`check` takes `--format` too).
- `download` asks the site for a link good for ten minutes and fetches the zip from it. It writes to `site-<id>-draft.zip` (or `-live.zip`) in the current folder, or to `--out`; a file already there is left alone unless `--force`, and a link or a folder is never written over.

**How a folder is sent.** As one zip, made here, the same bytes every time for the same files: entries stored uncompressed, sorted by name, dated 1980-01-01. The zip is the body of the request; the credential travels in the `Authorization` header and never in an address.

**Never sent:** hidden files and folders (`.git/`, `.env`, `.env.*`, `.htaccess` …), `node_modules/`, whatever the folder's `.markestignore` names (gitignore's patterns), and symbolic links, which are never followed, so nothing outside the folder is read. What was left out is listed on stderr, and under `left_out` with `--json`. A folder of more than 600 files or 50 MB is refused before anything is sent.

**With `--json`** stdout is one object:

| When | Object |
|---|---|
| `check` | `{"report": {…}, "left_out": [...]}` |
| `import`, made | What the site answered - `site`, `import`, `preview_url`, `replayed`, `report` - and `left_out` |
| `import`, needs approval | `{"status": "needs_approval", "report": {…}, "accept": "<digest>", "acknowledge_sensitive": false, "command": "markest site import …", "left_out": [...]}` |
| `download` | `{"site_id": …, "which": "draft", "file": …, "bytes": …}` |
| Refused | `{"error": {"code": …, "message": …}, "status": 409}`, with `retry_after` (seconds) when the site said how long to wait, `report` when it sent one, and `accept` and `command` when a review went stale |

`error.code` is the site's own word for the refusal (`stale_review`, `too_large`, `permission`, `rate_limited` …). Where there was no answer from the site it is `network`; for a refusal that carried none it is `http_<status>`.

**Credentials.** `check` and `import` use `/api/v2/sites/imports` with your sign-in, or an API key that has the Sites permissions `read_sites` and `write_sites`. `download` uses the agent tool `markest_site_download_link`.

## Keys

The keys of encrypted artifacts are kept in `keys.vault` in your account's settings folder: `%APPDATA%\markest` on Windows, `~/Library/Application Support/markest` on a Mac, `$XDG_CONFIG_HOME/markest` or `~/.config/markest` elsewhere, or the folder `MARKEST_HOME` names.

The file is encrypted (AES-256-GCM) under a random key that only your system's secret store holds:
- on a Mac, the login Keychain;
- on Linux, the Secret Service (GNOME Keyring or KWallet, through `secret-tool`);
- on Windows, the Data Protection API, which only your Windows account can open.

A copy of the folder opens nothing on its own.

Where no secure store can be used, such as a server with no desktop keyring, keys are not kept and the link still holds each one, unless you choose a plain file only your account can read: `markest login --insecure-storage`, or `MARKEST_SECRET_STORE=file` for a container. A version before 0.3.0 kept keys in `keys.json` in the clear. They move into the vault the first time it can be used, and that file is then removed.

If the secret store loses the key, for example when an administrator resets your Windows password, the vault can no longer be opened. The links still hold each artifact's key.

```bash
markest keys                           # the artifacts whose keys are kept — never the keys
markest keys --add 'https://…#key=…'   # keep a key (opened first, so a wrong one is never kept)
markest keys --forget <artifact>
```

A key is kept when you publish or update an encrypted artifact, and when you read one with `--remember`.

## The MCP server: encrypted artifacts for an AI agent

The Markest connector your agent may already use cannot open encrypted artifacts: it runs on the site, and the site never has the key. `markest mcp` is a small MCP server that runs on your machine beside it and offers only the tools for them — `markest_sealed_create`, `markest_sealed_read`, `markest_sealed_write`, `markest_sealed_remove_documents`, `markest_sealed_link` and `markest_sealed_keys` — sealing and opening here, with the keys kept as above.

```bash
# Claude Code
claude mcp add markest-sealed -- markest mcp                          # once you have run markest login
claude mcp add markest-sealed -e MARKEST_API_KEY=mk_live_… -- markest mcp   # or with a key
```

For Claude Desktop, Cursor, VS Code or Codex, add a stdio server whose command is `markest` (or `node /path/to/bin/markest.mjs`) with the argument `mcp`. It acts as your sign-in; where you do not sign in, put `MARKEST_API_KEY` in its environment. It speaks the MCP revisions 2025-06-18, 2025-03-26 and 2024-11-05.

**What it cannot avoid:** text an agent reads or writes through these tools passes through its conversation, so the company running the agent's model sees it. Markest never does. Each tool says so to the agent.

## Publishing a folder

```bash
markest publish ./docs
markest publish ./docs --update https://marke.st/p/01J…
```

- Every document keeps its folder. The artifact opens on `--default`, else the root `README` or `index`, else the first document, and is called `--title`, else that document's front matter title or first heading, else the folder's name.
- The site decides each document's type: markdown, HTML or code.
- Every image a document shows is uploaded once, as its own bytes, and the reference in the document is pointed at it. That covers markdown `![alt](img/chart.png)` and `[label]: img/chart.png`, and HTML `src`, `srcset`, `poster`, icons and CSS `url()`. An image no document shows is not uploaded.
- stdout is the address alone, so `url=$(markest publish ./docs)` works. What was left out and why goes to stderr.
- Updating sends only what changed: images not already there, then the added and changed documents. A document you gave a title or a type in the editor keeps it. A document gone from the folder stays unless you pass `--prune`. No image is ever removed.

**Never sent:** hidden files and folders (`.env`, `.npmrc`, `.git/` …); dependency folders (`node_modules`, `__pycache__`); build output (`build`, `dist`, `vendor`, `coverage`, `target`) unless `--include-output`; files that look like they hold a key, by name (`credentials.json`, `service-account*.json`, `*.pem`, `*.tfstate` …) or by content (a private key, or a Markest, Stripe, GitHub, Slack or AWS token), unless named with `--allow-file`; whatever `.markestignore` or `--ignore` names (gitignore's patterns); symbolic links, which are never followed.

**What does not work on the site:** an HTML page cannot load a stylesheet or script from beside it, or open another page, inside the frame it is shown in — it is published, and the command warns you. A markdown link to an image, `[chart](chart.png)`, is a link, not an image. Every image is one request, so a folder of many images takes a while at your plan's API rate; the command waits as long as the site asks.

## Pulling

`markest pull <artifact> <folder>` writes every document at its path. A path that would land outside the folder, or go through a link, is refused, and then nothing is written; a file already there is left alone unless `--force`.

## Exit codes

| Code | |
|---|---|
| 0 | Done |
| 1 | Failed, refused by the site, or done only in part (`grep`: nothing matched) |
| 2 | Asked wrongly |
| 3 | Waiting for you: to confirm publishing (the link to confirm is on stderr, and nothing is public until you open it), or to approve an import's report (`site import` prints the command that accepts it) |
| 4 | Refused as it stands: the folder cannot be published as it is (nothing sent), or the site refused a `site` command (`error.code` in `--json` says why) |
| 5 | Temporary, for the `site` commands: the site is busy (429 or 503) or the connection was lost or timed out. Safe to run the same command again |

## Development

```bash
npm test            # the tests, with node:test
npm run coverage    # with the coverage thresholds: lines 85, branches 70, functions 85
npm run mutate      # mutation testing with Stryker, per group of modules
```

`npm run mutate` holds each critical module (keys, sealing, what is written to disk, what keeps a key out of a message, the zip a site is sent as, what a refusal exits with) to a mutation score of 80 and every other module to 60. Each mutant's tests end themselves, and run with a home folder of their own under `reports/mutation/`, so no mutant can reach your profile, key or key store.

The modules the command shares with the Markest site — paths, content types, limits, sealing — are in `src/site/`, copied from the site so both judge and seal alike.

## License

MIT — Copyright (c) 2026 Techster Ltd. Techster Dynamics is a trading name of Techster Ltd (Company No. 17005321).
