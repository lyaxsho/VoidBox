[← Back to the readme](../readme.md)

# Self-hosting

## What you need
*   Node.js 20+
*   MongoDB Atlas cluster (or any MongoDB)
*   Telegram bot token, a channel for Standard storage, and `api_id` & `api_hash` from [my.telegram.org](https://my.telegram.org)
*   Resend API key (for email codes and reset links)
*   ffmpeg on the `PATH` (only for converted video playback; the Docker image includes it)

## Environment variables

### Backend (`backend/.env`)
The backend loads a root `.env` first, then `backend/.env`, which wins. Start from the variable names in [`.env.example`](../.env.example). Variables read by `backend/src`:

| Variable | Required | Purpose |
| --- | --- | --- |
| `MONGODB_URL` | yes | MongoDB connection string |
| `JWT_SECRET` | yes | Signs session JWTs (e.g. `openssl rand -hex 64`). The server does not start without one, or with an example value |
| `TELEGRAM_BOT_TOKEN` | yes | Standard storage bot (from @BotFather) |
| `TELEGRAM_CHANNEL_ID` | yes | Shared Standard storage channel (`-100…`) |
| `TG_API_ID`, `TG_API_HASH` | yes | MTProto app credentials (Secure mode, bot over MTProto) |
| `PORT` | no | API port (default 4000) |
| `LISTEN_HOST` | no | Interface to listen on (default all, or only this computer with `VOIDBOX_LOCAL_DEV`). Request limits trust the proxy's client address, so without Docker set `127.0.0.1` and let only the proxy reach the port |
| `NODE_ENV` | no | `production` on a server (the Docker image sets it) |
| `VOIDBOX_LOCAL_DEV` | no | `1` only on your own computer: relaxed request limits, a built-in `JWT_SECRET`, optional email verification, codes printed to the log. Ignored with `NODE_ENV=production` |
| `FRONTEND_URL` | no | Allowed CORS origins, comma-separated (default: localhost:5173 and :4173) |
| `APP_URL` | no | Frontend URL used in email links |
| `RESEND_API_KEY`, `EMAIL_FROM` | on a server | Email sending (Resend). Without it sign-up, sign-in codes and password resets are refused; local development prints the mail to the log |
| `REQUIRE_EMAIL_VERIFICATION` | no | New accounts always confirm their email with a code. `false` turns that off, only with `VOIDBOX_LOCAL_DEV` |
| `EMAIL_CODES_PER_HOUR` | no | Sign-in codes the whole server mails in an hour (300). Every sign-in without a password is one mail, so keep it within the Resend plan |
| `TEMP_TOKEN_SECRET` | no | Separate secret for short-lived link tokens (derived from `JWT_SECRET` if unset) |
| `ADMIN_SECRET` | no | Optional secret for the admin login check |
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
The API runs on a Linux VM with Docker Compose and two services:
*   **`api`**: built from `backend/Dockerfile` (Node 20 + ffmpeg), reads its variables from an env file.
*   **`caddy`**: TLS reverse proxy in front of `api`, with automatic HTTPS.

A named volume is mounted at `/uploads` and `UPLOAD_TEMP_DIR=/uploads`, so temp upload files, resumable sessions (`/uploads/resumable`) and the video preview cache survive container rebuilds. The compose file and Caddyfile live on the server, outside the repo. A minimal example:

```yaml
# docker-compose.yml (next to a checkout of this repo)
services:
  api:
    build: ./VoidBox/backend
    env_file: ./backend.env          # the variables listed above
    environment:
      UPLOAD_TEMP_DIR: /uploads
    volumes:
      - uploads:/uploads
    restart: unless-stopped
  caddy:
    image: caddy:2
    ports: ["80:80", "443:443"]
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
    restart: unless-stopped
volumes:
  uploads:
  caddy_data:
```

```caddyfile
# Caddyfile
api.your-domain.com {
    reverse_proxy api:4000
}
```

To deploy, on the VM: update the checkout to `origin/main` (`git pull`, or `git fetch && git reset --hard origin/main`), then run `docker compose up -d --build`.
