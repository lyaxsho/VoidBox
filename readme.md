<div align="center">

<img alt="VoidBox: drop a file, get a link. The bytes live in Telegram channels." src="docs/readme/hero.svg" width="100%" />

# VoidBox — Version ख
## Telegram-Powered File & Note Sharing

VoidBox is a file and note sharing web app that stores the bytes in **Telegram** channels. It has a React SPA frontend, a TypeScript Express backend, and MongoDB Atlas for users, drop metadata and sharing rules.

[Live Demo](https://voidbox.lyaxsh.com) · Frontend on Vercel · Backend on a Docker Compose VM

---

### 📱 Interface Preview

| **Dashboard** | **My Drops** |
| :---: | :---: |
| <img src="docs/readme/screens/dashboard.png" alt="VoidBox dashboard with drop counts, storage breakdown and recent drops" width="100%" /> | <img src="docs/readme/screens/my-drops.png" alt="My Drops grid with type filters, sort and search" width="100%" /> |
| **File Preview** | **Upload** |
| <img src="docs/readme/screens/preview.png" alt="Image drop open in the previewer with Open, Download and Share" width="100%" /> | <img src="docs/readme/screens/upload.png" alt="Upload page with storage mode, access, note, expiry and folder options" width="100%" /> |
| **Share Dialog** | **Phone** |
| <img src="docs/readme/screens/share.png" alt="Share dialog: add people by email, general access Restricted" width="100%" /> | <img src="docs/readme/screens/phone-my-drops.png" alt="My Drops on a phone with the bottom navigation" width="45%" /> |

<sub>Screenshots from a local build with a test account and sample data.</sub>

---

</div>

## 🧭 Architecture

<img alt="Standard storage: a shared bot channel. Secure storage: your own Telegram channel. Up to 8 GB per upload in either." src="docs/readme/storage-modes.svg" width="100%" />

VoidBox supports two storage types. They decide **where the bytes live**, not who can open them:
1. **Standard Storage (Shared Bot Channel)**: Uploads are sent to VoidBox's bot channel. No Telegram account needed.
2. **Secure Storage (User Private Channel)**: Uploads are sent to the user's own private channel using their MTProto session, which the server keeps in MongoDB so it can read the files back.

In both modes the upload lands as a temporary file on the server (`UPLOAD_TEMP_DIR`), is sent to Telegram, then deleted. Telegram's MTProto AES-IGE protects the transfer to Telegram; it is not end-to-end encryption, and the server can read what it relays. Uploads go up to 8 GB (`MAX_UPLOAD_GB`); files over ~2000 MiB are stored as several Telegram parts.

### 🔗 Sharing (per drop, like Google Drive)
Every drop has its own access setting, picked by its owner on upload or later from **Share**:
*   **Restricted**: only the owner and the people they add by email (they sign in with that email; drops appear under *Shared with me*). Every share link to it is off.
*   **Only links you made**: also anyone with one of the owner's share links, each with its own password, end date and download limit. The normal address stays private. Making a link on a Restricted drop switches to this.
*   **Anyone with the link**: anyone with the randomly generated link can view and download, no account needed.

Access is enforced on every read (`/file`, `/download`, `/thumb`, `/note-content`, `/zip-list`, `/video-preview`, `/media`; see `backend/src/sharing.ts`). Shared Secure drops are read from the owner's channel with the owner's linked session and relayed by the server. New uploads default to Restricted; drops created before sharing keep their old behaviour (Standard → link, Secure → restricted).

```mermaid
graph TB
    subgraph Browser["Browser Client"]
        UI["React 18 SPA<br/>voidbox.lyaxsh.com"]
    end
    subgraph Vercel["Vercel"]
        CDN["Static frontend bundle<br/>(deploys on push to main)"]
    end
    subgraph VM["Linux VM · Docker Compose"]
        Caddy["caddy<br/>TLS reverse proxy"]
        API["api · Express :4000<br/>(ffmpeg included)"]
        Vol[("uploads volume<br/>temp files · resumable sessions<br/>video preview cache")]
        Cron["Expiry sweep + temp janitor"]
        Queue["Standard upload queue"]
    end
    subgraph DB["MongoDB Atlas"]
        Mongo["(users · files · user_files<br/>file_chunks · abuse_flags)"]
    end
    subgraph TG["Telegram Network"]
        SharedCh["Shared bot channel<br/>standard storage"]
        UserCh["User MTProto channels<br/>secure storage"]
    end
    subgraph Email["Resend"]
        Mail["Sign-in & verification codes"]
    end
    UI --> CDN
    UI -- "REST + JWT" --> Caddy
    Caddy --> API
    API --> Vol
    API --> Mongo
    API -- "Standard Upload" --> SharedCh
    API -- "Secure Upload (MTProto Session)" --> UserCh
    API -- "Email codes / reset links" --> Mail
    Cron --> Mongo
    Queue --> SharedCh
```

---

## ✨ Features

### 🔐 Authentication
*   **Email & Password:** `bcrypt` password hashing and JWT sessions.
*   **Email Code Sign-In:** Request a 6-digit code by email (valid 10 minutes) and sign in without a password. Attempts are rate-limited.
*   **Email Verification:** New accounts confirm their address with an emailed code.
*   **Telegram MTProto Link:** Link a Telegram account with an OTP code and optional 2FA password to use Secure mode. The session is stored on the user's MongoDB record, not in the JWT.
*   **Password Reset:** Emailed 15-minute reset links and a change-password page.

### 📤 Upload Page
*   **Resumable Uploads:** Files go up in 8 MB chunks into a server-side session (`resumableUpload.ts`). A dropped connection, a page reload or a server restart only costs the chunk in flight; uploads can be paused and resumed.
*   **Multi-File Queue:** Per-file progress, speed, pause, cancel and status badges. The queue keeps running while you open previews or other pages.
*   **Global Drag & Drop:** Full-screen dropzone overlay anywhere in the app.
*   **Clipboard Insertion:** Paste files or screenshots with `Ctrl/Cmd + V`.
*   **Upload Options:** Storage mode (Standard or Secure), who can open it, a note, an expiry and a folder or tags.
*   **Auto-Retry:** Transient failures (5xx/408/429/network) retry with exponential backoff and jitter.
*   **Confirm-on-Leave:** Warns before closing the tab during an upload.

### 📚 My Drops
*   **Grid & List Views:** Tiles render in batches and are memoized, so large vaults stay quick.
*   **Filters, Search & Sort:** Type filters (Images, Videos, Documents, Archives, Notes, Starred, Shared with me, Expiring), instant search and sort.
*   **Drive-Style Selection:** Click, Shift-click or `Ctrl+A`, then act on the selection from a bar: share, move, trash, download.
*   **Rename, Move & Folders:** Rename in place (`F2`), move between folders, star and tag drops.
*   **Trash with Undo:** Deleting moves drops to the trash with an undo toast; restore them from the Trash page, or delete them for good. Items leave Trash (and Telegram) after 30 days.
*   **Expiry Badges:** Colour-coded countdowns for drops that expire.
*   **Mobile:** Bottom navigation, touch-friendly tiles and actions.

### ⌨️ Keyboard Shortcuts
Press `?` anywhere for the full list. Highlights: `/` search, `U` upload, `N` new note, `[` toggle sidebar, `G` then `L`/`U`/`T`/`H` to jump between pages, `Space` quick look, `F2` rename, `Del` trash, `Esc` clear selection.

### 🖼️ Preview Engine & Streaming
*   **Video Player:** HTTP Range streaming for instant seeking, audio track switching, embedded subtitles (served as WebVTT), and a converted H.264 copy for codecs the browser can't play (HEVC phone videos and similar; `media.ts`, `videoPreview.ts`, ffmpeg).
*   **Audio, Images & PDF:** Native playback and viewers.
*   **ZIP Explorer:** Lists archive contents without downloading the whole file.
*   **Code & Markdown:** Syntax highlighting with line numbers, and a rendered Markdown view.
*   **Sharing from the Preview:** Share dialog, copy link and a QR code for opening the drop on a phone.
*   **Offline Handling:** Losing the connection shows an offline screen with retry instead of a broken page.

### ⚡ Background Transfers
*   **Worker-Thread MTProto:** Secure uploads run in a Worker Thread (`uploadWorker.ts`), so health checks and API calls stay fast during multi-GB transfers.
*   **WASM AES-IGE:** `wasmIge.ts` swaps GramJS's pure-JS AES-IGE (MTProto transport encryption) for mtcute's WASM build.
*   **Bot over MTProto:** With `TG_API_ID`/`TG_API_HASH` set, the Standard bot uploads over MTProto (`botMtproto.ts`) in parts up to 2000 MiB instead of 19 MB Bot API chunks.
*   **Parallel Senders:** Large files go through several MTProto connections at once.
*   **Upload Now, Send Later:** Once the bytes are on the server, the API answers and the Telegram transfer finishes in the background (`bgUploadStore.ts`). The preview page shows live progress.
*   **Optional Speed Cap:** `SECURE_UPLOAD_RATE_MBPS` / `SECURE_DOWNLOAD_RATE_MBPS` (default 0 = off) can cap transfers on a small VM.
*   **Temp Janitor:** Orphaned temp files (3 h) and abandoned resumable sessions (24 h) are cleaned up automatically.

### 🔔 Notifications
*   **Live Announcements:** Admins publish notifications that reach open tabs over Server-Sent Events (`sse.ts`), with an unread badge.
*   **Expiry Watcher:** The app warns you before your own drops expire.

### 🛠️ Admin Dashboard
*   **Analytics:** Users, verified accounts, Telegram links and storage use.
*   **User Management:** Verify, grant admin, unlink Telegram, or delete accounts.
*   **File Control:** Browse, search and delete standard drops.
*   **Notification Manager:** Create, edit and remove announcements.

---

## 🗂️ Project Structure

```
VoidBox/
├── backend/
│   ├── src/
│   │   ├── index.ts              # Express setup, rate limits, cron + janitor timers
│   │   ├── env.ts                # Loads .env (root, then backend/)
│   │   ├── routes.ts             # Upload, download, previews, My Drops, sharing, trash, folders
│   │   ├── resumableUpload.ts    # Chunked, resumable upload sessions
│   │   ├── sharing.ts            # Per-drop access checks
│   │   ├── media.ts              # Audio/subtitle tracks and converted streams (ffmpeg)
│   │   ├── videoPreview.ts       # Cached H.264 copies of unplayable videos
│   │   ├── auth.ts               # Login, email codes, Telegram link, profile
│   │   ├── admin.ts              # Admin stats, users, files, notifications
│   │   ├── jwtAuth.ts            # JWT helpers
│   │   ├── models.ts             # Mongoose schemas
│   │   ├── db.ts                 # MongoDB connection
│   │   ├── telegram.ts           # GramJS MTProto functions (secure storage)
│   │   ├── telegramBot.ts        # Bot API functions (standard storage)
│   │   ├── botMtproto.ts         # Standard bot logged in over MTProto
│   │   ├── telegramPool.ts       # GramJS client pool, upload limits
│   │   ├── standardStorage.ts    # Standard direct & chunked uploads
│   │   ├── uploadQueue.ts        # Concurrency-controlled standard upload queue
│   │   ├── secureUpload.ts       # Spawns uploads in a Worker Thread
│   │   ├── uploadWorker.ts       # Worker: MTProto parallel upload
│   │   ├── wasmIge.ts            # AES-256-IGE (MTProto transport) via WASM
│   │   ├── bgUploadStore.ts      # Registry of in-flight background uploads
│   │   ├── uploadProgressStore.ts # Progress for upload polling
│   │   ├── sse.ts                # Server-Sent Events for live notifications
│   │   ├── logRedact.ts          # Strips tokens and secrets from logs
│   │   ├── fleetTelemetry.ts     # Optional CPU/memory/disk heartbeat
│   │   ├── email.ts              # Resend email templates
│   │   ├── cron.ts               # Expired-drop cleanup and temp janitor
│   │   └── test-*.ts, bench-transfer.ts # Manual Telegram transfer checks
│   ├── test/                     # node:test unit tests (npm test)
│   ├── Dockerfile                # node:20-alpine + ffmpeg
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   │   ├── HomePage.tsx          # Landing page
│   │   │   ├── DashboardPage.tsx     # Signed-in home: stats, storage, recent
│   │   │   ├── UploadPage.tsx        # Upload queue and options
│   │   │   ├── LibraryPage.tsx       # My Drops: grid/list, filters, selection bar
│   │   │   ├── FilePreviewPage.tsx   # Preview page
│   │   │   ├── MediaPreview.tsx      # Video/audio player
│   │   │   ├── PlayerTracks.tsx      # Audio track and subtitle menus
│   │   │   ├── ShareDialog.tsx       # Per-drop sharing
│   │   │   ├── MoveDialog.tsx        # Move to folder
│   │   │   ├── TrashPage.tsx         # Trash page: restore or delete
│   │   │   ├── ShortcutsHelp.tsx     # "?" shortcuts sheet
│   │   │   ├── TextDropPage.tsx      # Notes
│   │   │   ├── LoginPage.tsx         # Password and email-code sign-in
│   │   │   ├── LinkTelegramModal.tsx # Telegram link for Secure mode
│   │   │   ├── AdminPage.tsx         # Admin dashboard
│   │   │   ├── NotificationPanel.tsx # Announcement inbox
│   │   │   ├── Sidebar.tsx, MobileBottomNav.tsx # Navigation
│   │   │   └── ...                   # Dialogs, viewers, shared UI
│   │   ├── landing/              # Landing page scene
│   │   ├── hooks/                # useAuth, useTheme, useLocalStorage, ...
│   │   ├── lib/
│   │   │   ├── api.ts            # API client (VITE_BACKEND_URL)
│   │   │   ├── resumableUpload.ts # Chunked upload client
│   │   │   ├── trash.ts          # Trash API helpers
│   │   │   └── motion/           # Springs and animation loop
│   │   ├── App.tsx               # Routes, layout, keyboard shortcuts
│   │   └── main.tsx              # React entry
│   ├── public/                   # Static assets, robots.txt, sitemap
│   ├── vercel.json               # SPA rewrite + noindex headers
│   ├── tailwind.config.js
│   └── package.json
├── docs/readme/                  # README artwork and screenshots
├── scripts/readme-art/           # Satori script that renders docs/readme/*.svg
├── .env.example                  # Variable names for backend/.env
└── readme.md
```

---

## 🔄 Dynamic Workflows

### 1. Upload Flow (Standard vs. Secure Storage)

<img alt="Upload flow: drop, relay through the server, land in Telegram, share and expire" src="docs/readme/upload-flow.svg" width="100%" />

The app sends each file through a resumable session; when every byte is on the server, the complete step hands the temp file to the same pipeline as the single-request `POST /api/upload` (which still works for older clients):

```mermaid
sequenceDiagram
    actor User
    participant UI as React UI
    participant API as Backend API
    participant Disk as Temp volume
    participant DB as MongoDB
    participant TG as Telegram

    User->>UI: Drop / Paste / Select File
    UI->>API: POST /api/upload/resumable (name, size, type)
    API-->>UI: Session id, offset, 8 MB chunk size
    loop each 8 MB chunk
        UI->>API: PUT /api/upload/resumable/:id?offset=N
        API->>Disk: Append bytes
        API-->>UI: New offset (409 + offset if out of sync)
    end
    Note over UI,API: On network loss or reload: GET /api/upload/resumable/:id, continue from offset
    UI->>API: POST /api/upload/resumable/:id/complete (mode, access, expiry, folder)
    API->>DB: Save metadata (File & UserFile)
    API-->>UI: Slug (transfer continues in background)

    alt storage_mode = secure
        API->>TG: Worker thread, parallel MTProto senders → user's "VoidBox Drive" channel
    else storage_mode = standard
        API->>TG: Bot (MTProto, or Bot API chunks) → shared channel
    end
    Note over API,TG: Files over ~2000 MiB go up as several parts (FileChunk rows)
    API->>Disk: Delete temp file
    UI->>API: Poll GET /api/upload-progress/:uploadId
```

### 2. Authentication Flow

```mermaid
stateDiagram-v2
    [*] --> CodeRequest: Enter email address
    CodeRequest --> EnterCode: POST /api/auth/magic-link/request mails a 6-digit code (known or new address alike)
    EnterCode --> CodeChecked: POST /api/auth/email-code/verify -> JWT
    CodeChecked --> MainLibrary: Known account
    CodeChecked --> NameAndPassword: New account, made when its code is entered
    NameAndPassword --> MainLibrary: POST /api/auth/finish-signup (password optional)
    EnterCode --> PasswordLogin: "Use my password"
    PasswordLogin --> MainLibrary: POST /api/auth/login -> JWT

    MainLibrary --> MTProtoLink: (Optional) Link Telegram
    state MTProtoLink {
        [*] --> RequestCode: POST /api/auth/link-telegram/sendCode (phone)
        RequestCode --> VerifyCode: POST /api/auth/link-telegram/verify (OTP + optional 2FA)
        VerifyCode --> CreateChannel: Private "VoidBox Drive" channel
        CreateChannel --> SaveCredentials: Session saved on the User document
    }
```

### 3. File Download & Streaming

```mermaid
sequenceDiagram
    actor Viewer
    participant API as Backend API
    participant DB as MongoDB
    participant TG as Telegram

    Viewer->>API: GET /api/download/:slug (Range supported)
    API->>DB: Fetch file metadata
    Note over API: sharing.ts: owner, invited email, or link access?

    alt no access
        API-->>Viewer: 401 / 403
    else expired
        API-->>Viewer: 410 (Expired)
    end

    alt storage_mode = secure
        Note over API: Loads the owner's session from MongoDB
        API->>TG: MTProto stream from the message (iterDownload)
    else storage_mode = standard
        API->>TG: Bot download (MTProto or Bot API)
    end
    Note over API,TG: Multi-part files are streamed part by part
    TG-->>API: Bytes
    API-->>Viewer: Pipe the stream to the client
```

---

## ⚙️ Setup & Configuration

### Prerequisites
*   Node.js 20+
*   MongoDB Atlas cluster (or any MongoDB)
*   Telegram bot token, a channel for Standard storage, and `api_id` & `api_hash` from [my.telegram.org](https://my.telegram.org)
*   Resend API key (for email codes and reset links)
*   ffmpeg on the `PATH` (only for converted video playback; the Docker image includes it)

### Environment Variables

#### Backend (`backend/.env`)
The backend loads a root `.env` first, then `backend/.env`, which wins. Start from the variable names in [`.env.example`](.env.example). Variables read by `backend/src`:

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

#### Frontend (`frontend/.env`)

```env
VITE_BACKEND_URL=https://api.your-domain.com/api   # default: http://localhost:4000/api
```

---

## 🏃 Running Locally

### 1. Start the Backend API
```sh
cd backend
npm install
npm run build
npm start
```
*   Needs a `backend/.env` (see above). Set `VOIDBOX_LOCAL_DEV=1` there on your own computer. The API listens on [http://localhost:4000](http://localhost:4000) unless `PORT` is set.
*   `npm run dev` rebuilds and restarts on change; `npm test` runs the unit tests.

### 2. Start the Frontend
```sh
cd frontend
npm install
npm run dev
```
*   The app starts at [http://localhost:5173](http://localhost:5173) and talks to `VITE_BACKEND_URL` (default `http://localhost:4000/api`).

---

## 📚 API Endpoints

All routes are under `/api`. "Auth" means a `Authorization: Bearer <JWT>` header.

### 🔑 Authentication (`/api/auth`)
| Method & path | Purpose |
| --- | --- |
| `POST /login` | Email + password → JWT |
| `POST /magic-link/request` | Email a 6-digit code to any address, with the same answer for a known and a new one (name kept for older clients) |
| `POST /email-code/verify` | Exchange an emailed code for a JWT. A new address gets its account here (`new_account: true`) |
| `POST /finish-signup` | Name and optional first password, right after a new account's code |
| `POST /confirm/code`, `POST /confirm` | "Confirm it's you" with an emailed code or the password. Making an access token needs it, once per 15 minutes and login |
| `POST /check-email`, `POST /signup`, `POST /resend-verification` | Kept for pages opened before the update. They say nothing about whether an address has an account |
| `GET /verify-email?token=…`, `GET /magic-link/verify?token=…` | Legacy link-based verification and sign-in |
| `GET /me` | Current user profile and settings |
| `PATCH /change-name` | Update display name |
| `PATCH /secure-upload` | Toggle default storage mode |
| `POST /link-telegram/sendCode` | Start Telegram linking (phone number) |
| `POST /link-telegram/verify` | Confirm OTP and optional 2FA, save session |
| `DELETE /link-telegram` | Unlink Telegram |
| `POST /request-password-change` | Email a 15-minute reset link |
| `POST /reset-password` | Set a new password with the emailed token |
| `GET /queue-status` | Standard upload queue status (admins) |

### 📤 Uploads
| Method & path | Purpose |
| --- | --- |
| `GET /limits` | Max upload size and Telegram part size |
| `POST /upload/resumable` | Start a session `{name,size,mimetype,lastModified}` → `{id,offset,chunkBytes}` |
| `GET /upload/resumable/:id` | Session state and server offset |
| `PUT /upload/resumable/:id?offset=N` | Append a chunk (raw bytes); `409` with the real offset if out of sync |
| `POST /upload/resumable/:id/complete` | Finish with the same form fields as `POST /upload` |
| `DELETE /upload/resumable/:id` | Cancel and delete the session |
| `POST /upload` | Single-request multipart upload (files or text notes) |
| `GET /upload-progress/:uploadId` | Background transfer progress |

### 📁 Files, Previews & Media
| Method & path | Purpose |
| --- | --- |
| `GET /file/:slug` | Drop metadata |
| `GET /download/:slug` | Download or stream (Range supported) |
| `GET /thumb/:slug` | Thumbnail |
| `GET /note-content/:slug` | Text note contents |
| `GET /zip-list/:slug` | ZIP archive listing |
| `GET /video-preview/:slug/status`, `GET /video-preview/:slug` | Start / fetch the converted H.264 copy |
| `GET /media/:slug/tracks` | Audio and subtitle tracks |
| `GET /media/:slug/subtitles/:n` | Embedded subtitle as WebVTT |
| `GET /media/:slug/stream` | Converted stream (e.g. another audio track) |
| `POST /flag` | Report a drop for abuse |

### 📚 My Drops, Sharing & Trash (Auth)
| Method & path | Purpose |
| --- | --- |
| `GET /mydrops` | List your drops |
| `PATCH /mydrops/:slug` | Rename, move to folder, star, tag |
| `PATCH /mydrops/:slug/expiry` | Change expiry |
| `GET /mydrops/:slug/share`, `PATCH /mydrops/:slug/share` | Read / change access and invited people |
| `GET /shared-with-me` | Drops shared with your email |
| `GET /mydrops/trash`, `POST /mydrops/trash` | List trash / move drops to trash |
| `POST /mydrops/trash/restore` | Restore from trash (undo) |
| `POST /mydrops/trash/purge` | Delete picked items, or everything in trash, for good |
| `DELETE /mydrops/trash/:slug` | Delete a trashed drop for good |
| `DELETE /mydrops/:slug`, `POST /mydrops/bulk-delete` | Delete one / many drops |
| `POST /folders`, `PATCH /folders/:name`, `DELETE /folders/:name` | Create, rename, delete folders |
| `GET /notifications/active` | Active announcements |
| `GET /notifications/stream` | Server-Sent Events stream of announcements |

### 🛡️ Admin (`/api/admin`, admin only)
| Method & path | Purpose |
| --- | --- |
| `POST /verify` | Check admin access |
| `GET /stats` | Global counts and storage metrics |
| `GET /users`, `PATCH /users/:id`, `DELETE /users/:id` | List users; `verify_email` / `toggle_admin` / `unlink_telegram`; delete a user and their files |
| `GET /files`, `DELETE /files/:id` | List / delete standard drops |
| `GET /notifications`, `POST /notifications` | List / create announcements |
| `PATCH /notifications/:id`, `DELETE /notifications/:id` | Edit / remove an announcement |
| `GET /api/queue-stats` | Upload queue and memory diagnostics |

---

## 🚀 Deployment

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

---

## 🎨 README Artwork
The banner and diagrams in `docs/readme/` are rendered from code with [Satori](https://github.com/vercel/satori). Edit `scripts/readme-art/generate.mjs`, then:
```sh
cd scripts/readme-art
npm install
npm run build
```
Screenshots in `docs/readme/screens/` are captured from a local build with a test account.

---

## 🤝 Contributing
1. Fork the Repository.
2. Create your Feature Branch (`git checkout -b feature/AmazingFeature`).
3. Commit your changes (`git commit -m 'Add some AmazingFeature'`).
4. Push to the Branch (`git push origin feature/AmazingFeature`).
5. Open a Pull Request.

---

## 📄 License
VoidBox is open source under the [GNU Affero General Public License v3.0](LICENSE). You can use, copy, change and share it, but if you share a changed version or run one as a service, you must publish its source code under the same license.

Two parts have their own terms:
- `cli/` is under the [MIT License](cli/LICENSE).
- `frontend/src/components/approved/` holds third-party components from React Bits, under [their license](frontend/src/components/approved/LICENSE.md). As an extra permission under section 7 of the AGPL, you may combine VoidBox with them and share the result.

---

## 🏅 Credits

- Developed by [lyaxsho](https://www.github.com/lyaxsho) // [contact@lyaxsh.com](mailto:contact@lyaxsh.com) 
- Assisted by [Tanmay Singh](https://www.github.com/tanmaysingh3856) // [tanmaysingh3856@gmail.com](mailto:tanmaysingh3856@gmail.com)
