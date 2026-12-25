# voidbox-cli

Upload, download and share your [VoidBox](https://voidbox.lyaxsh.com) files from a terminal.

## Install

You need [Node](https://nodejs.org) 20 or newer. There is nothing else to install.

```
npm install -g voidbox-cli
voidbox login
```

`login` asks for a token. Make one on VoidBox in Settings → Developer: "files:read" to list and download, "files:write"
to upload, "share" to make links. Then send a file and get a link back:

```
voidbox put "holiday video.mp4" --link
```

To update, run the install line again. To remove it: `npm uninstall -g voidbox-cli`.
From a copy of the code: `npm link` in this folder, or `node bin/voidbox.mjs`.

## Commands

```
voidbox login [--api URL]     # asks for the token; or: voidbox login < token.txt
voidbox whoami | limits
voidbox ls [--limit N] [--type file|note] [--search text]
voidbox put <file...> [--link] [--folder NAME] [--expiry-days N] [--notes TEXT] [--no-wait]
voidbox get <slug> [-o PATH|-] [--force]
voidbox info <slug> | status <slug>
voidbox rm <slug...> --yes
voidbox commands --json      # manifest of commands and flags
```

- `put` uploads in resumable chunks (each with `X-Chunk-SHA256`), retries transient errors, remembers the
  session per file (path + size + mtime) so running it again resumes. Unless `--no-wait`, it polls until the
  Telegram push is done and reports `verified` (server sha256 equals the local one).
- `put` waits at most two hours for Telegram (`VOIDBOX_WAIT_MS`), then reports `pending`; the server goes on by itself.
- `get` downloads to a new `PATH.<random>.part`, stops at the file's size or when nothing arrives for two minutes
  (`VOIDBOX_STALL_MS`), checks sha256 while streaming, then renames. Refuses to overwrite without `--force`.
  Without `-o` a name that starts with a dot gets a `_` in front.
- After `--` everything is a file name: `voidbox put --link -- ./*`.
- Config: `%APPDATA%\voidbox\config.json` (Windows) or `$XDG_CONFIG_HOME|~/.config/voidbox/config.json`, mode 0600.
  Env: `VOIDBOX_TOKEN`, `VOIDBOX_API`, `VOIDBOX_CONFIG_DIR`, `VOIDBOX_SITE` (share link base).
  The API must be https (http only on this computer, or with `VOIDBOX_ALLOW_HTTP=1`). A saved token is only sent to the
  server it was saved for.
- `--json`: success on stdout `{"schema_version":1,"ok":true,"command":...,"data":...}`, errors on stderr
  `{"schema_version":1,"ok":false,"command":...,"error":{code,message,retryable,hint}}`.
- Exit codes: 0 ok, 1 other, 2 usage, 3 auth, 4 not found, 5 conflict/needs `--yes`/exists, 6 timeout/unavailable.

Tests: `npm test` (fake in-memory API, CLI run as a child process).

Licence: MIT, see `LICENSE`.
