# Changelog

## 0.6.0 — 2026-12-29

- Use `markest data` to list and read services, export live or draft data, and import a JSON archive as drafts.
- Use `markest workflow` to create drafts, start activated workflows, inspect runs and cancel a run with its receipt.
- Use `markest template` to search Marketplace and install private copies of documents and sites.
- Request additional permissions at sign-in with `--data`, `--workflows`, `--market` or `--ai`. Default permissions stay the same.

## 0.5.0 — 2026-12-17

### New
- **`markest site check <folder|zip>`** says what importing a website made elsewhere would do, and makes nothing: a summary, then the issues grouped by category, each with its files and what to do. `--json` prints the report as one object.
- **`markest site import <folder|zip> --name <name> --slug <slug>`** makes a new private draft site from it. Nothing is published: a site is published by a person, in Markest.
  - A report with nothing to approve is imported at once. One that needs approval is printed with the exact command that imports it as reviewed (`--accept <digest>`), and the command stops with exit code 3. Files that may hold secrets also need `--acknowledge-sensitive`.
  - If the files changed after the review, the site answers with the new report to review, exit code 3 again.
  - The same import run again returns the draft already made: a create carries an idempotency key made from the files, the name, the slug and the workspace (or `--idempotency-key`), which is never printed. A create whose answer never came is sent once more with that key, and never without one.
  - Also `--workspace`, `--source-label`, `--licence` and `--format auto|static|markest-site`.
- **`markest site download <site-id>`** writes one of your sites as a zip, as it is being worked on or, with `--live`, as it is live; `--out` names the file, and a file already there is left alone unless `--force`.
- A folder is sent as one zip made by the command itself, the same bytes every time: stored entries, sorted names, a fixed date. Hidden files and folders (`.git/`, `.env*`), `node_modules/`, whatever `.markestignore` names and symbolic links are never sent, and a folder of more than 600 files or 50 MB is refused before anything is sent.
- **Exit code 5**, for the `site` commands: the site is busy (429 or 503, with `retry_after` in `--json` when it said how long) or the connection was lost or timed out, so the same command is safe to run again. Codes 0 to 4 mean what they did; for the `site` commands a refusal is exit 4 with `error.code` in `--json`.

### Changed
- The README documents the `site` commands, their `--json` objects and the exit codes.

### Fixed
- `markest secret run` masks secrets whose appearances overlap in a command's output as one stretch. Before, with two values where the end of one is the start of the other, the part of the second past the first was shown.
- A multi-line secret whose lines end with a lone carriage return now has each of its lines masked on its own, as one with LF or CRLF endings already had.

## 0.4.2 — 2026-12-16

### Changed
- Published on npm as `markest-cli`: install with `npm install -g markest-cli`, or run a command with `npx markest-cli <command>`. Installing from GitHub still works. The commands are the same as in 0.4.1.
- The package names its author and where to report a problem, and the README is titled Markest CLI.

## 0.4.1 — 2026-11-28

### New
- **`markest list --signing on|off`** and **`--signing-status <s>`** (`unsent`, `out`, `completed`, `declined` or `cancelled`: where an artifact's latest signing request stands) find artifacts by e-signing, and the list gains a SIGNING column when the site reports it.

### Fixed
- A system secret store that answers slowly is no longer taken for one that cannot be used. On a Windows machine short of memory, Windows PowerShell can take over 40 seconds to start: the Data Protection API calls now get 120 seconds, and a program stopped for time is reported as a timeout rather than as the code its stopping left behind.

### Changed
- The README documents `markest secret list`, `set` and `run`.
- A test run leaves nothing in the system's temporary directory: each test process works in a folder of its own, removed when it exits.

## 0.4.0 — 2026-11-27

### New
- **`markest secret`** works with an artifact's secret slots: a markdown fence opened as ```` ```secret <name> ```` holds a credential the document needs and no reader sees.
- **`markest secret list <artifact>`** shows each slot's name, its state (empty, held or sealed), whether agents may ask for its value, and its document. It never shows a value.
- **`markest secret set <artifact> <name>`** fills a slot from an environment variable (`--env <VAR>`), a file (`--file <path>`) or piped standard input, so a credential goes into the artifact without being printed anywhere: not on success, not in an error, not with `--json`. It is the way to fill a slot an agent left empty without the value entering the agent's context.
  - With **`--sealed`** the value is sealed on this machine with the key it keeps for the artifact (made and kept first when there is none), and the site only ever holds an envelope.
- **`markest secret run <artifact> --env <VAR>=<name> -- <command>`** runs a command with secrets in its environment without showing them, and exits with the command's own exit code.
  - A secret agents may only ask for waits for the person's approval with `--wait`.
  - The command is started directly, never through a shell, and nothing runs unless every secret was handed over.
  - Its output passes through a masker that replaces each value, and its base64 and URL-encoded forms, with `[secret]`. This guards against accidental display; a program that transforms a value can still show it.

## 0.3.1 — 2026-10-09

### Changed
- The README says how to install the command from GitHub: `npm install -g github:techdyn/markest-cli`.
- Comments and test names no longer refer to records outside this repository.

## 0.3.0 — 2026-10-02

### Fixed
- If browser sign-in cannot start its local listener, the command now stops promptly with the error instead of keeping a five-minute wait alive.

### New
- **`markest login`** signs in with OAuth in your browser, choosing on the site what to allow. Over SSH, on a Linux with no display, or with `--device`, it shows a code to type at marke.st instead. `--with-key` keeps an API key, read from stdin and checked with the site first.
- **`markest logout`** ends the sign-in on the site and forgets it here. **`markest status`** says which credential the commands use and where it is kept.
- Commands use your sign-in first, then `MARKEST_API_KEY`, then a kept key; `MARKEST_AUTH=key` or `MARKEST_AUTH=oauth` chooses one. The access token is refreshed by itself.

### Changed
- **What the command keeps is encrypted:** the sign-in and the keys of encrypted artifacts are sealed under a key only your system's secret store holds, the Keychain, the Secret Service or Windows' Data Protection API.
  - Keys kept in `keys.json` by 0.2.0 move into `keys.vault` and that file is removed.
  - Where no secure store can be used, nothing is kept unless `--insecure-storage` (or `MARKEST_SECRET_STORE=file`) chooses a file only your account can read.
- `MARKEST_HOME` names the folder for everything the command keeps, replacing `MARKEST_KEYRING`.
- `markest mcp` acts as your sign-in, so an agent client needs no key in its configuration.

## 0.2.0 — 2026-10-01

### New
- **Artifacts encrypted end to end.** `markest publish --sealed` seals every document on your machine and sends only ciphertext; the address it prints carries the key. `read`, `pull` and `publish --update` open them with the key in their link or the one kept on this machine.
- **`markest mcp`:** a local MCP server with the tools for encrypted artifacts — create, read, write, remove documents, link, keys — for an AI agent beside the Markest connector, which cannot open them.
- **`markest keys`:** the keys of encrypted artifacts this machine keeps — listed, added from a link once it opens, forgotten.
- **Everything else the site does:** `draft` (no account), `read`, `pull`, `list`, `show`, `set`, `visibility`, `delete`, `images`, `versions`, `diff`, `restore`, `comments`, `reply`, `resolve`, `link`, `collaborators`, `fork`, `views`, `preview`, `grep`, and `tools` and `call` for any of the site's agent tools.

### Changed
- `markest --url <site> publish …`: a global flag before the command no longer has its value taken for the command.
- `markest` with no command, or `--help`, lists every command; `markest help <command>` shows one.
- `delete --json` refused partway adds a line saying which artifacts were already deleted.

### Fixed
- **Images a folder shows** are found as CommonMark reads them: an address with backslash escapes (`chart\_v2.png`) is the file it names; `\![a](x.png)` is a link, not an image; a blank line holding spaces, or written with Windows line endings, ends a paragraph; `&amp;` and the other character references in an HTML attribute are decoded. A local script not named `.js` is warned about like any other.
- **Titles:** an empty first heading (`# #`) no longer names the artifact "#", and a title ending in a hash (`# Learning C#`) keeps it.
- **`publish --update`:** the dry run, and the report of an update that fails, give the artifact's own title and opening document unless others are asked for, never the folder's.
- **`images --add`** refuses a file such as `notes.constructor`, which it took for an image.

## 0.1.0 — 2026-09-29

- `markest publish <folder>`: a folder as one artifact, its images uploaded and pointed at, `--update` sending only what changed.
