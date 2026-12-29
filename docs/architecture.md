[← Back to the readme](../readme.md)

# Architecture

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

## Storage modes

1. **Standard Storage (Shared Bot Channel)**: Uploads are sent to VoidBox's bot channel. No Telegram account needed.
2. **Secure Storage (User Private Channel)**: Uploads are sent to the user's own private channel using their MTProto session, which the server keeps in MongoDB so it can read the files back.

In both modes the upload lands as a temporary file on the server (`UPLOAD_TEMP_DIR`), is sent to Telegram, then deleted. Standard files are also kept, encrypted with a key that exists only in the server's memory, for up to 24 hours after they were last read (`backend/src/blockCache.ts`), because Telegram sends one server only about 8 MB/s. Telegram's MTProto AES-IGE protects the transfer to Telegram; it is not end-to-end encryption, and the server can read what it relays. Uploads go up to 8 GB (`MAX_UPLOAD_GB`); files over ~2000 MiB are stored as several Telegram parts.

## Sharing (per drop, like Google Drive)
Every drop has its own access setting, picked by its owner on upload or later from **Share**:
*   **Restricted**: only the owner and the people they add by email (they sign in with that email; drops appear under *Shared with me*). Every share link to it is off.
*   **Only links you made**: also anyone with one of the owner's share links, each with its own password, end date and download limit. The normal address stays private. Making a link on a Restricted drop switches to this.
*   **Anyone with the link**: anyone with the randomly generated link can view and download, no account needed.

Access is enforced on every read (`/file`, `/download`, `/thumb`, `/note-content`, `/zip-list`, `/video-preview`, `/media`; see `backend/src/sharing.ts`). Shared Secure drops are read from the owner's channel with the owner's linked session and relayed by the server. New uploads default to Restricted; drops created before sharing keep their old behaviour (Standard → link, Secure → restricted).

## Background Transfers
*   **Worker-Thread MTProto:** Secure uploads run in a Worker Thread (`uploadWorker.ts`), so health checks and API calls stay fast during multi-GB transfers.
*   **WASM AES-IGE:** `wasmIge.ts` swaps GramJS's pure-JS AES-IGE (MTProto transport encryption) for mtcute's WASM build.
*   **Bot over MTProto:** With `TG_API_ID`/`TG_API_HASH` set, the Standard bot uploads over MTProto (`botMtproto.ts`) in parts up to 2000 MiB instead of 19 MB Bot API chunks.
*   **Parallel Senders:** Large files go through several MTProto connections at once.
*   **Upload Now, Send Later:** Once the bytes are on the server, the API answers and the Telegram transfer finishes in the background (`bgUploadStore.ts`). The preview page shows live progress.
*   **Optional Speed Cap:** `SECURE_UPLOAD_RATE_MBPS` / `SECURE_DOWNLOAD_RATE_MBPS` (default 0 = off) can cap transfers on a small VM.
*   **Temp Janitor:** Orphaned temp files (3 h) and abandoned resumable sessions (24 h) are cleaned up automatically.

## Workflows

### 1. Upload Flow (Standard vs. Secure Storage)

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

## Project Structure

```
VoidBox/
├── backend/
│   ├── src/
│   │   ├── index.ts              # Express setup, rate limits, cron + janitor timers
│   │   ├── env.ts                # Runtime, then backend/.env, then root .env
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
│   ├── Dockerfile                # node:24-alpine + ffmpeg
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
├── docs/                         # These guides, and the readme pictures
├── cli/                          # voidbox-cli, the command line tool
├── ops/backup/                   # Database backup scripts
├── .env.example                  # Variable names for backend/.env
└── readme.md
```
