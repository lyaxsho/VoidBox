[← Back to the readme](../readme.md)

# Self-hosting

## What you need
*   Node.js 24 LTS
*   MongoDB Atlas cluster (or any MongoDB)
*   Telegram bot token, a channel for Standard storage, and `api_id` & `api_hash` from [my.telegram.org](https://my.telegram.org)
*   Resend API key (for email codes and reset links)
*   ffmpeg on the `PATH` (only for converted video playback; the Docker image includes it)

## Environment variables

### Backend (`backend/.env`)
Runtime variables take precedence, including empty values. The backend fills missing keys from `backend/.env`, then from the root `.env`. Start from the variable names in [`.env.example`](../.env.example). Variables read by `backend/src`:

| Variable | Required | Purpose |
| --- | --- | --- |
| `MONGODB_URL` | yes | MongoDB connection string |
| `JWT_SECRET` | yes | Signs session JWTs (e.g. `openssl rand -hex 64`). Outside local development the server requires at least 32 random characters and rejects example values |
| `TELEGRAM_BOT_TOKEN` | yes | Standard storage bot (from @BotFather) |
| `TELEGRAM_CHANNEL_ID` | yes | Shared Standard storage channel (`-100…`) |
| `TG_API_ID`, `TG_API_HASH` | yes | MTProto app credentials (Secure mode, bot over MTProto) |
| `PORT` | no | API port (default 4000) |
| `LISTEN_HOST` | no | Bind to `127.0.0.1` for a same-host proxy. In Docker, keep the API port private to the proxy network. |
| `TRUSTED_PROXY_IPS` | no | Comma-separated proxy IPs or CIDRs. Blank believes a proxy on the same machine or private network, one hop only. When set, unlisted peers are refused; route health checks through the proxy. `none` ignores all forwarded headers, for an API without a proxy |
| `MULTI_WORKER` | no | `1` on every API process when several share one database. Leave it out for one: limits, sign-in checks and reading counts then stay in memory, which is much faster |
| `NODE_ENV` | no | `production` on a server (the Docker image sets it) |
| `VOIDBOX_LOCAL_DEV` | no | `1` only on your own computer: relaxed request limits, a built-in `JWT_SECRET`, optional email verification, codes printed to the log. Ignored with `NODE_ENV=production` |
| `FRONTEND_URL` | no | Allowed CORS origins, comma-separated (default: localhost:5173 and :4173) |
| `APP_URL` | no | Frontend URL used in email links |
| `RESEND_API_KEY`, `EMAIL_FROM` | on a server | Email sending (Resend). Without it sign-up, sign-in codes and password resets are refused; local development prints the mail to the log |
| `REQUIRE_EMAIL_VERIFICATION` | no | New accounts always confirm their email with a code. `false` turns that off, only with `VOIDBOX_LOCAL_DEV` |
| `EMAIL_CODES_PER_HOUR` | no | Sign-in codes the whole server mails in an hour (300). Every sign-in without a password is one mail, so keep it within the Resend plan |
| `TEMP_TOKEN_SECRET` | no | Separate secret for short-lived link tokens (derived from `JWT_SECRET` if unset) |
| `ADMIN_SECRET` | no | Optional secret for the admin login check (e.g. `openssl rand -hex 32`). Outside local development one shorter than 16 characters is switched off, and the log says so. Admin accounts work without it |
| `UPLOAD_TEMP_DIR` | no | Temp uploads, resumable sessions, media cache (default: OS temp dir) |
| `MAX_UPLOAD_GB` | no | Max upload size (default 8) |
| `DISK_RESERVE_GB` | no | Disk that uploads always leave free (default 3) |
| `UPLOAD_SPACE_GB` | no | Disk all uploads together may use while they wait for Telegram (default 36) |
| `CACHE_GB` | no | Disk for encrypted copies of recently used Standard files, so downloads don't wait for Telegram (default 10, 0 turns it off). Uploads take this space back when they need it |
| `CACHE_HOURS` | no | How long a copy stays after it was last read (default 24) |
| `CACHE_SECURE` | no | `1` keeps Secure files too (default off) |
| `UPLOAD_SPACE_PER_USER_GB` | no | The same for one account (default 20, never less than one largest upload) |
| `UPLOAD_IDLE_SECONDS` | no | An upload that sends nothing for this long is given up (default 60) |
| `UPLOAD_WORKER_SILENCE_MIN` | no | A send to Telegram without progress for this long starts again (default 10) |
| `STANDARD_UPLOAD_CONCURRENCY` | no | Standard upload workers (default 4, scaled down under memory pressure) |
| `STANDARD_TRANSPORT` | no | `bot_api` forces Bot API chunks instead of bot-over-MTProto |
| `BOT_MTPROTO_SESSION_FILE` | no | Where the bot's MTProto session is cached |
| `SECURE_UPLOAD_CONCURRENCY`, `SECURE_UPLOAD_INFLIGHT` | no | MTProto upload tuning |
| `SECURE_DOWNLOAD_CONCURRENCY`, `SECURE_DOWNLOAD_INFLIGHT`, `SECURE_DOWNLOAD_CHUNK_KB` | no | MTProto download tuning |
| `SECURE_UPLOAD_RATE_MBPS`, `SECURE_DOWNLOAD_RATE_MBPS` | no | Optional speed caps (0 = off) |
| `FFMPEG_PATH`, `FFPROBE_PATH` | no | ffmpeg/ffprobe binaries (default: from `PATH`) |
| `MEDIA_STREAMS_MAX` | no | Concurrent converted media streams (default 3) |
| `VIDEO_PREVIEW_CACHE_MB` | no | Converted video cache size (default 4096) |
| `VIDEO_PREVIEW_MAX_SOURCE_MB` | no | Largest video that gets a converted copy (default 2048) |
| `FLEET_URL`, `FLEET_KEY`, `FLEET_INTERVAL_SECONDS` | no | Optional telemetry heartbeat |
| `TZ` | no | Server time zone |

### Frontend (`frontend/.env`)

```env
VITE_BACKEND_URL=https://api.your-domain.com/api   # default: http://localhost:4000/api
```


## Run it on your computer

### 1. Backend
```sh
cd backend
npm install
npm run build
npm start
```
*   Needs a `backend/.env` (see above). Set `VOIDBOX_LOCAL_DEV=1` there on your own computer. The API listens on [http://localhost:4000](http://localhost:4000) unless `PORT` is set.
*   `npm run dev` rebuilds and restarts on change; `npm test` runs the unit tests.

### 2. Frontend
```sh
cd frontend
npm install
npm run dev
```
*   The app starts at [http://localhost:5173](http://localhost:5173) and talks to `VITE_BACKEND_URL` (default `http://localhost:4000/api`).

## Deployment

### Frontend (Vercel)
The Vercel project is connected to this repository: every push to `main` deploys production.
*   **Root Directory:** `frontend`
*   **Build Command:** `npm run build` · **Output Directory:** `dist`
*   **Environment Variable:** `VITE_BACKEND_URL=https://<your-api-domain>/api`
*   `frontend/vercel.json` rewrites every non-file path to `index.html` (SPA routing) and adds `noindex` headers to private pages.

### Backend (Docker Compose on a VM)

The [Compose example](../ops/proxy/compose.yaml) runs the Node 24 API and [Caddy](../ops/proxy/Caddyfile) on a dedicated network. Only Caddy publishes ports. The API accepts the proxy at its assigned IP. Use a subnet that does not overlap existing networks and change the subnet, Caddy address and trusted address together. The API also permits authenticated internal loopback reads for media and ZIP downloads.

1. Copy `.env.example` to `ops/proxy/backend.env` and set your backend values. Use persistent credentials and the intended database and storage settings. This file is ignored by Git.
2. Set `VOIDBOX_API_SITE` in the shell to your API hostname. Point its DNS at the VM. Run the following from the repository root.

```sh
docker compose -f ops/proxy/compose.yaml config --quiet
docker compose -f ops/proxy/compose.yaml up -d --build
```

The example mounts a named volume at `/uploads` for temporary files, resumable sessions and preview data. When upgrading an existing installation, preserve the existing volume and project name. Apply the proxy settings to the existing deployment before switching traffic. Verify the public health endpoint through Caddy and confirm that port 4000 is inaccessible from outside.

Caddy access logging stays off. The example removes request objects and response headers from structured error logs. Keep raw URLs, cookies, authorization and grant headers out of any upstream or external logging systems. A proxy that shares the same host with other processes should use a dedicated network where possible. Every client on an allowed source address is trusted.

Run `ops/proxy/check.sh` from the repository root with Docker and OpenSSL available to verify the example on a temporary private network. It starts its own MongoDB, API and Caddy instances, checks both access paths, and forces a proxy error using synthetic headers and a synthetic URL. The test removes its containers and network on exit.

### File previews

Direct and shared file previews use an allowlist and check up to 512 bytes from the beginning of the file. This is a signature check, not a full decoder or malware scan. PDF, unknown types, mismatches and ranges without the original prefix are served as binary attachments. An SVG keeps its type, so it shows as a picture on a page, but its address only downloads. Download bytes and byte-range positions are preserved. Existing browser caches may retain previous preview headers until they expire.

### Running multiple API workers

Set `MULTI_WORKER=1` on all workers. Use the same MongoDB database and JWT secret on all of them. Keep worker clocks synchronized. The API creates TTL indexes at startup for rate counters, sliding limits, admin attempts, confirmations, ended logins and reader allowances. Give the service permission to create indexes. Expiration is checked on access even before MongoDB removes old rows.

Session checks read from the primary on every authenticated request. Allow for the extra database traffic when sizing the deployment. A database outage blocks protected requests. Replace older workers together to avoid mixed enforcement. Existing in-memory limits and confirmations do not migrate, so some users may have to confirm their identity again.

On standalone MongoDB, a worker that stops between reserving a quota and finishing a request can consume a quota slot. A download from a link with a limit is not lost: when the worker sending it stops, the same reader can fetch it again after about 10 seconds without using another count.

**Uploads.** Every worker needs the same `UPLOAD_TEMP_DIR` volume, mounted at the same path. Each upload records the worker that sends it to Telegram. Workers report to the database every 5 seconds. When one stops, or is silent for 30 seconds, another worker continues its uploads from the last part Telegram confirmed. Without a shared volume, only the same machine can continue them, and they are dropped after 10 minutes without a sign of their worker.

Send each login to one worker, because progress and unfinished chunks are tracked by the worker that receives them. In Caddy:

```caddyfile
reverse_proxy api-a:4000 api-b:4000 {
	lb_policy header Authorization
	health_uri /api/health
}
```

Keep all workers behind one outgoing IP address, for example on one host. Telegram can end a login that is used from two addresses at the same time, and any worker may read a shared file through its owner's login. Upload concurrency (`STANDARD_UPLOAD_CONCURRENCY`) and the temporary space reserved for uploads are counted per worker, so divide them by the number of workers.

From the repository root, run `sh backend/test/integration/replicas.sh` with Docker and OpenSSL. It creates an isolated MongoDB 8 instance, two API workers and a shared test volume. It checks limits, confirmation, sign-out, a byte-for-byte transfer and parallel ranges on a single-use link. It then measures two 15-second library workloads with 1,001 files at concurrency 1 and 4. Measurements include JSON parsing. The test uses local storage and relaxed development limits. It does not contact Telegram or measure production capacity.
