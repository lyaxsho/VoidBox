# voidbox-cli

Command-line client for VoidBox. Node >= 20, no dependencies.

```
npm link            # in this folder, then use `voidbox`; or: node bin/voidbox.mjs
voidbox login --token vbp_... [--api URL]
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
- `get` downloads to `PATH.part`, checks sha256 while streaming, then renames. Refuses to overwrite without `--force`.
- Config: `%APPDATA%\voidbox\config.json` (Windows) or `$XDG_CONFIG_HOME|~/.config/voidbox/config.json`, mode 0600.
  Env: `VOIDBOX_TOKEN`, `VOIDBOX_API`, `VOIDBOX_CONFIG_DIR`, `VOIDBOX_SITE` (share link base).
- `--json`: success on stdout `{"schema_version":1,"ok":true,"command":...,"data":...}`, errors on stderr
  `{"schema_version":1,"ok":false,"command":...,"error":{code,message,retryable,hint}}`.
- Exit codes: 0 ok, 1 other, 2 usage, 3 auth, 4 not found, 5 conflict/needs `--yes`/exists, 6 timeout/unavailable.

Tests: `npm test` (fake in-memory API, CLI run as a child process).
