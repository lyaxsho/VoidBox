<div align="center">

<img alt="VoidBox: drop a file, get a link. The bytes live in Telegram." src="docs/readme/hero.svg" width="100%" />

# VoidBox — Version ख
## Modern, Privacy-Focused, Telegram-Powered Cloud Storage

VoidBox is an outstanding, secure, and privacy-friendly file and text storage web application that transforms **Telegram** into an infinite, free cloud storage driver. It features a modern React SPA frontend, a TypeScript Express backend, and leverages MongoDB Atlas to map users, files, and channels dynamically.

[Live Demo](https://voidbox.lyaxsh.com) · Backend on [Railway](https://railway.com)

---

### 📱 Interface Preview

| **Dashboard (Welcome Screen)** | **Multi-File Upload Queue** |
| :---: | :---: |
| <img src="https://voidbox-backend.fly.dev/api/download/vLfwSLT8Lbe7iGD2" alt="VoidBox Dashboard Interface" width="100%" /> | <img src="https://voidbox-backend.fly.dev/api/download/2qLlNAsWX7U5h_m5" alt="Multi-File Upload Queue" width="100%" /> |
| **User Library Dashboard** | **Bulk File Selector** |
| <img src="https://voidbox-backend.fly.dev/api/download/xb9FNix75W5IcLuq" alt="User Library Dashboard" width="100%" /> | <img src="https://voidbox-backend.fly.dev/api/download/LgqTs19s1yRxGm0c" alt="Bulk File Selector" width="100%" /> |
| **Interactive File Previewer** | **Mobile Desk Handoff (QR Code)** |
| <img src="https://voidbox-backend.fly.dev/api/download/uVErYdV2J1oaeksh" alt="Interactive File Previewer" width="100%" /> | <img src="https://voidbox-backend.fly.dev/api/download/XuXImqfwRPM4mlsH" alt="QR Code Sharing" width="100%" /> |

---

</div>

## 🧭 Architecture

<img alt="Standard storage: a shared bot channel. Secure storage: your own Telegram channel. Up to 8 GB per upload in either." src="docs/readme/storage-modes.svg" width="100%" />

VoidBox supports two storage types. They decide **where the bytes live**, not who can open them:
1. **Standard Storage (Shared Bot Channel)**: Uploads are sent to VoidBox's bot channel. No Telegram account needed.
2. **Secure Storage (User Private Channel)**: Uploads are sent to the user's own private channel using their MTProto session, which the server keeps in MongoDB so it can read the files back.

In both modes the upload lands as a temporary file on the server (`UPLOAD_TEMP_DIR`), is sent to Telegram, then deleted. Telegram's MTProto AES-IGE protects the transfer to Telegram; it is not end-to-end encryption. Uploads go up to 8 GB; files over ~2000 MiB are stored as several parts.

### 🔗 Sharing (per drop, like Google Drive)
Every drop has its own access setting, picked by its owner on upload or later from **Share**:
*   **Restricted**: only the owner and the people they add by email (they sign in with that email; drops appear under *Shared with me*).
*   **Anyone with the link**: anyone with the randomly generated link can view and download, no account needed.

Access is enforced on every read (`/file`, `/download`, `/thumb`, `/note-content`, `/zip-list`, `/video-preview`; see `backend/src/sharing.ts`). Shared Secure drops are read from the owner's channel with the owner's linked session and relayed by the server. New uploads default to Restricted; drops created before sharing keep their old behaviour (Standard → link, Secure → restricted).

```mermaid
graph TB
    subgraph Browser["Browser Client"]
        UI["React 18 SPA<br/>voidbox.lyaxsh.com"]
    end
    subgraph Vercel["Vercel CDN"]
        CDN["Static Frontend Bundle"]
    end
    subgraph Railway["Railway · voidbox-backend"]
        API["Express API<br/>:4000"]
        Cron["Hourly cron<br/>expired file cleanup"]
        Queue["Standard upload queue"]
    end
    subgraph DB["MongoDB Atlas"]
        Mongo["(users · files · user_files<br/>file_chunks · abuse_flags)"]
    end
    subgraph TG["Telegram Network"]
        SharedCh["Shared bot channel<br/>standard storage"]
        UserCh["User MTProto channels<br/>secure storage"]
    end
    subgraph Email["Resend Service"]
        Mail["noreply@voidbox.lyaxsh.com"]
    end
    UI --> CDN
    UI -- "REST + JWT" --> API
    API --> Mongo
    API -- "Standard Upload" --> SharedCh
    API -- "Secure Upload (MTProto Session)" --> UserCh
    API -- "Verify / Magic Link" --> Mail
    Cron --> Mongo
    Queue --> SharedCh
```

---

## ✨ Features

### 🔐 Authentication
*   **Email & Password:** Native authorization with `bcrypt` password hashing and JWT validation (replacing old Supabase Auth).
*   **Email Verification:** Gated access option (`REQUIRE_EMAIL_VERIFICATION=true`) requiring newly signed-up users to confirm their address via transactional verification emails.
*   **Magic Link Sign-In:** One-click email verification login with single-use, 15-minute expiration tokens.
*   **Telegram MTProto Link:** User linking with an OTP code and optional 2FA password. The Telegram session is stored on the user's MongoDB record, not in the JWT.
*   **Password Strength Meter:** Real-time entropy evaluation visualizer with 4-bar indicator and dictionary check.

### 📤 Upload Page
*   **Multi-File Queue:** Concurrent file uploader tracking individual speeds, percentage bars, cancellation triggers, and status badges.
*   **Global Drag & Drop:** Full-screen blurred dropzone overlay triggered anywhere on the page.
*   **Clipboard Insertion:** Paste files or screenshot snapshots directly into the queue via `Ctrl/Cmd + V`.
*   **Auto-Retry Engine:** Automatic recovery for transient issues (5xx/408/429/network errors) using exponential backoff (500ms ➔ 1s ➔ 2s) with random jitter.
*   **Canvas Thumbnails:** Live client-side thumbnail generation for images and videos.
*   **Confirm-on-Leave:** Safety dialog preventing users from accidentally closing the page during ongoing uploads.

### 📚 Personal Library ("My Drops")
*   **Virtual Card List:** Performance-optimized card grids using `content-visibility: auto` to virtualize off-screen files.
*   **Debounced Search:** Instant search filter matching titles, sizes, and file categories with a 180ms debounce threshold.
*   **Responsive Sorting:** Select and sort by Upload Date, File Name, Size, or Extension, with toggleable Ascending/Descending controls.
*   **Bulk Select & Delete:** Mass operations supporting Shift + Click selections and rapid API deletions (up to 100 files simultaneously).
*   **Storage Usage Pill:** Dynamic header visualizer rendering the current allocated data limits.
*   **Expiry Countdown Badges:** Color-coded timers displaying the remaining lifespan of public drops (green ➔ amber ➔ red ➔ expired).
*   **Mobile Enhancements:** Touch-first **Swipe-to-delete** gestures and **Pull-to-refresh** actions.

### 🖼️ Preview Engine & Streaming
*   **Media Players:** Native HTML5 audio and video playback, supporting HTTP Range requests for instant video seeking.
*   **PDF Viewer:** Sandboxed iframe renderer for documents.
*   **ZIP File Explorer:** Previews zip archive indices without forcing a complete file download.
*   **Syntax Highlighting:** Integrated Prism highlighting parser supporting line numbering for over 30 coding languages.
*   **Markdown Renderer:** Instant toggle tab between markdown source and parsed rich-text representation.
*   **QR Code Sharing:** SVG QR code generation for quick file sharing to mobile devices.
*   **Web Share Integration:** Triggers the native mobile OS sharing sheet on touch devices, falling back to clipboard copying on desktop.

### ⚡ Background Uploads (Secure Mode)
*   **Worker-Thread Encryption:** MTProto AES-IGE runs in a dedicated Worker Thread (`uploadWorker.ts`), so health checks and API calls stay fast during multi-GB uploads.
*   **WASM AES-IGE:** `wasmIge.ts` swaps GramJS's pure-JS AES-IGE (MTProto transport encryption) for mtcute's WASM build.
*   **Parallel Senders:** Large files upload through several MTProto connections at once, with staggered starts to spread CPU load.
*   **Upload Now, Send Later:** Files land on disk, the API answers immediately, and the Telegram transfer finishes in the background (`bgUploadStore.ts`). The preview page shows live speed, ETA and CPU-throttle warnings.
*   **Optional Speed Cap:** Transfers run at full speed. `SECURE_UPLOAD_RATE_MBPS` / `SECURE_DOWNLOAD_RATE_MBPS` (default 0 = off) can cap Secure files over 500 MB on a small VM.

### 🔔 Notifications & Accounts
*   **Live Announcements:** Admins publish notifications that reach open tabs instantly over Server-Sent Events (`sse.ts`), with an unread badge in the sidebar.
*   **Password Reset:** Emailed 15-minute reset links and a dedicated change-password page.
*   **Expiry Presets & Watcher:** Pick an expiry when dropping a file or note; the app warns you before your own drops expire.

### 🛠️ Admin Dashboard
*   **Aggregate Analytics:** Comprehensive charts illustrating total users, verified accounts, active Telegram connections, and overall storage usage.
*   **User Management Sheet:** View, filter, verify, designate admin privileges, unlink Telegram sessions, or remove accounts entirely.
*   **Global File Control:** Browse, search, and delete any standard file drop.
*   **Notification Manager:** Create, edit and remove site-wide announcements.

---

## 🗂️ Project Structure

```
VoidBox/
├── backend/
│   ├── src/
│   │   ├── index.ts              # Express initialization & db connection
│   │   ├── routes.ts             # Core business endpoints (Upload, Download, ZIP)
│   │   ├── auth.ts               # Local login, magic link, and MTProto link endpoints
│   │   ├── admin.ts              # Paginated stats and control panel handlers
│   │   ├── models.ts             # Mongoose schemas (File, User, UserFile, chunks)
│   │   ├── telegram.ts           # GramJS MTProto client functions for secure storage
│   │   ├── telegramBot.ts        # Telegram Bot API functions for standard storage
│   │   ├── telegramPool.ts       # GramJS client connection pooling manager
│   │   ├── standardStorage.ts    # Direct & chunked upload distribution logics
│   │   ├── uploadQueue.ts        # Concurrency-controlled standard upload queue
│   │   ├── secureUpload.ts       # Spawns secure uploads in a Worker Thread
│   │   ├── uploadWorker.ts       # Worker: MTProto encryption + parallel upload
│   │   ├── wasmIge.ts            # AES-256-IGE (MTProto transport) via WASM
│   │   ├── bgUploadStore.ts      # Registry of in-flight background uploads
│   │   ├── uploadProgressStore.ts # Progress/ETA for upload polling
│   │   ├── sse.ts                # Server-Sent Events for live notifications
│   │   ├── fleetTelemetry.ts     # Optional CPU/memory/disk heartbeat
│   │   ├── email.ts              # Resend email templates (Verify & Magic link)
│   │   └── cron.ts               # Expired file cleanup worker
│   ├── Dockerfile
│   ├── railway.json          # Railway build + healthcheck config
│   ├── fly.toml              # Legacy Fly.io config
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   │   ├── HomePage.tsx      # Main greeting lander
│   │   │   ├── UploadPage.tsx    # Drag-drop file queue uploader
│   │   │   ├── LibraryPage.tsx   # Sortable/searchable library dashboard
│   │   │   ├── FilePreviewPage.tsx # Dynamic multimedia content renderer
│   │   │   ├── LoginPage.tsx     # Strength-check forms & magic link portals
│   │   │   ├── AdminPage.tsx     # Platform analytics dashboard
│   │   │   ├── NotificationPanel.tsx # Announcement inbox
│   │   │   ├── ChangePasswordPage.tsx # Password reset form
│   │   │   └── Sidebar.tsx       # Desktop layout navigation panel
│   │   ├── hooks/
│   │   │   ├── useAuth.ts        # Client login credentials & token tracker
│   │   │   └── useLocalStorage.ts # Offline settings & state caches
│   │   ├── lib/
│   │   │   └── api.ts            # Client-side endpoint configurations
│   │   ├── App.tsx               # Root layout, routes, and keyboard shortcuts
│   │   └── main.tsx              # React mounting root
│   ├── tailwind.config.js
│   └── package.json
├── docs/readme/              # README artwork (generated SVGs)
├── scripts/readme-art/       # Satori script that renders docs/readme/*.svg
└── readme.md                     # Documentation
```

---

## 🔄 Dynamic Workflows

### 1. Upload Flow (Standard vs. Secure Storage)

<img alt="Upload flow: drop, encrypt and send, land in Telegram, share and expire" src="docs/readme/upload-flow.svg" width="100%" />

VoidBox determines standard vs. secure storage modes based on the user's preferences and linked Telegram accounts:

```mermaid
sequenceDiagram
    actor User
    participant UI as React UI
    participant API as Backend API
    participant DB as MongoDB
    participant TG as Telegram
    
    User->>UI: Drop / Paste / Select File
    UI->>UI: Create Client-Side Canvas Thumbnail
    UI->>API: POST /api/upload (Multipart Form Data)
    Note over API: Verify Auth Token & size limits.<br/>Generate Unique URL Slug.
    
    alt storage_mode = secure
        Note over API: gramJS MTProto Upload
        API->>TG: Send File to User's private "VoidBox Drive" Channel
        TG-->>API: Returns telegram_message_id
    else storage_mode = standard
        alt size > 19MB (Chunked)
            Note over API: Telegram Bot API has 20MB download limit.<br/>File split into 19MB chunks.
            loop for each chunk
                API->>TG: Bot sendDocument -> Shared Channel
                TG-->>API: Returns telegram_file_id & message_id
                API->>DB: Record FileChunk entry
            end
        else size <= 19MB (Direct)
            API->>TG: Bot sendDocument -> Shared Channel
            TG-->>API: Returns telegram_file_id & message_id
        end
    end
    
    API->>DB: Save metadata (File & UserFile)
    API-->>UI: Return upload metadata (Slug, name, size)
    UI->>UI: Render Completed Drop card & display toast
```

### 2. Authentication Flow

VoidBox handles native user login, magic link generation, and Telegram account linking:

```mermaid
stateDiagram-v2
    [*] --> CheckEmail: Enter email address
    CheckEmail --> RegisterAccount: Email not in DB
    CheckEmail --> LoginOptions: Email registered
    
    state RegisterAccount {
        [*] --> SignupPost: POST /api/auth/signup
        SignupPost --> SendVerification: REQUIRE_EMAIL_VERIFICATION = true
        SendVerification --> ClickLink: User opens verification email link
        ClickLink --> VerifiedSession: GET /api/auth/verify-email -> JWT Issued
    }
    
    state LoginOptions {
        [*] --> PasswordLogin: POST /api/auth/login -> JWT Issued
        [*] --> MagicLinkRequest: POST /api/auth/magic-link/request
        MagicLinkRequest --> MagicMail: Sends Resend email link
        MagicMail --> MagicVerify: GET /api/auth/magic-link/verify -> JWT Issued
    }

    VerifiedSession --> MainLibrary: Authenticated
    PasswordLogin --> MainLibrary: Authenticated
    MagicVerify --> MainLibrary: Authenticated
    
    MainLibrary --> MTProtoLink: (Optional) Link Telegram
    state MTProtoLink {
        [*] --> RequestCode: POST /link-telegram/sendCode (Phone number)
        RequestCode --> VerifyCode: Enter OTP & optional 2FA password
        VerifyCode --> CreateChannel: Client builds private "VoidBox Drive" channel
        CreateChannel --> SaveCredentials: Save MTProto session to User document
    }
```

### 3. File Download & Streaming

```mermaid
sequenceDiagram
    actor Viewer
    participant API as Backend API
    participant DB as MongoDB
    participant TG as Telegram
    
    Viewer->>API: GET /api/download/:slug
    API->>DB: Fetch file metadata
    
    alt is_expired?
        API-->>Viewer: Return 410 (Expired)
    end
    
    alt storage_mode = secure
        Note over API: Loads the owner's session from MongoDB
        API->>TG: MTProto stream download from message ID (iterDownload)
        TG-->>API: Return binary stream (Supports Range seek)
    else storage_mode = standard
        alt is_chunked = true
            loop for each chunk
                API->>TG: Bot getFile & download chunk stream
                TG-->>API: Send chunk stream
            end
        else is_chunked = false
            API->>TG: Bot getFile & download file stream
            TG-->>API: Send file stream
        end
    end
    
    API-->>Viewer: Pipe binary stream directly to client
    Note over API: Update download count increment
```

---

## ⚙️ Setup & Configuration

### Prerequisites
*   Node.js (v20+ recommended)
*   MongoDB Atlas cluster
*   Telegram account, bot token, and developer credentials (`api_id` & `api_hash` from [my.telegram.org](https://my.telegram.org))
*   Resend API account (for transaction emails)

### Environment Variables

#### Backend Configuration (`backend/.env`)
Create a `.env` file inside the `backend` folder:

```env
# Database
MONGODB_URL=mongodb+srv://<user>:<password>@cluster.mongodb.net/voidbox

# Server
PORT=4000
NODE_ENV=production
FRONTEND_URL=https://voidbox.lyaxsh.com   # Comma-separated for multiple origins

# Secrets
JWT_SECRET=your_jwt_secret_key           # Generate via: openssl rand -hex 64
TEMP_TOKEN_SECRET=your_temp_token_secret
ADMIN_SECRET=your_admin_secret_key

# Email (Resend)
RESEND_API_KEY=re_your_api_key
EMAIL_FROM=VoidBox <noreply@voidbox.lyaxsh.com>
APP_URL=https://voidbox.lyaxsh.com
REQUIRE_EMAIL_VERIFICATION=true

# Telegram API Configuration (Secure Mode)
TG_API_ID=1234567                         # Get from my.telegram.org
TG_API_HASH=your_telegram_api_hash       # Get from my.telegram.org

# Telegram Bot Configuration (Standard Mode)
TELEGRAM_BOT_TOKEN=your_bot_token        # Get from @BotFather
TELEGRAM_CHANNEL_ID=-100xxxxxxxxxx        # ID of your shared Telegram storage channel

# Concurrency & throttling
STANDARD_UPLOAD_CONCURRENCY=4
SECURE_UPLOAD_CONCURRENCY=2
SECURE_UPLOAD_RATE_MBPS=0                # 0 = no speed cap
SECURE_DOWNLOAD_RATE_MBPS=0
TZ=Asia/Kolkata
```

#### Frontend Configuration (`frontend/.env`)
Create a `.env` file inside the `frontend` folder:

```env
VITE_BACKEND_URL=https://<your-railway-domain>/api
```

---

## 🏃 Running Locally

### 1. Start the Backend API
```sh
cd backend
npm install
npm run dev
```
*   The API server will listen on [http://localhost:4000](http://localhost:4000) (or the port defined in your `.env` file).

### 2. Start the Frontend Application
```sh
cd frontend
npm install
npm run dev
```
*   The application client starts at [http://localhost:5173](http://localhost:5173).

---

## 📚 API Endpoints

### 🔑 Authentication Routes
*   `POST /api/auth/check-email` — Check if an email address is already registered.
*   `POST /api/auth/signup` — Register a new account (initiates email verification if enabled).
*   `POST /api/auth/login` — Sign in with credentials, returns a session JWT.
*   `GET  /api/auth/verify-email?token=...` — Verify email via verification link token.
*   `POST /api/auth/resend-verification` — Request a new email verification token.
*   `POST /api/auth/magic-link/request` — Request a one-click magic sign-in link.
*   `GET  /api/auth/magic-link/verify?token=...` — Verify magic link token, signs user in, and auto-verifies email.
*   `GET  /api/auth/me` — Returns the current authenticated user's profile and active settings.
*   `POST /api/auth/link-telegram/sendCode` — Initiates secure Telegram MTProto linking.
*   `POST /api/auth/link-telegram/verify` — Validates the Telegram OTP code and optional 2FA password to save the session.
*   `DELETE /api/auth/link-telegram` — Removes active Telegram session integrations.
*   `PATCH /api/auth/secure-upload` — Toggle user's default storage mode (Standard vs. Secure).
*   `PATCH /api/auth/change-name` — Update the display name.
*   `POST /api/auth/request-password-change` — Email a 15-minute password reset link.
*   `POST /api/auth/reset-password` — Set a new password using the emailed token.
*   `GET  /api/auth/queue-status` — Retrieve current job status for standard file uploads.

### 📁 File & Storage Routes
*   `POST /api/upload` — Upload files or text notes (configured with multi-file headers).
*   `GET  /api/file/:slug` — Retrieve basic file metadata.
*   `GET  /api/download/:slug` — Download or stream target file.
*   `GET  /api/note-content/:slug` — Fetch raw contents of text note drops.
*   `GET  /api/zip-list/:slug` — List file index entries of zip archives.
*   `GET  /api/mydrops` — List all files and notes uploaded by the current user.
*   `DELETE /api/mydrops/:slug` — Delete a specific file.
*   `POST /api/mydrops/bulk-delete` — Batch deletion endpoint (supports up to 100 slugs).
*   `POST /api/flag` — Flag drops for abuse.
*   `GET  /api/upload-progress/:uploadId` — Poll status/progress of background chunk processing.
*   `GET  /api/notifications/active` — Active announcements for the current user.
*   `GET  /api/notifications/stream` — Server-Sent Events stream of new announcements.

### 🛡️ Admin Routes
*   `GET  /api/admin/stats` — Retrieve global system counts and storage metrics.
*   `GET  /api/admin/users` — Fetch a paginated list of registered users.
*   `PATCH /api/admin/users/:id` — Perform administrative actions on a user (`verify_email`, `toggle_admin`, `unlink_telegram`).
*   `DELETE /api/admin/users/:id` — Delete a user and clean up all their files.
*   `GET  /api/admin/files` — Fetch a paginated list of all public standard files.
*   `DELETE /api/admin/files/:id` — Remove a file from standard storage.
*   `GET|POST /api/admin/notifications` — List or create announcements.
*   `PATCH|DELETE /api/admin/notifications/:id` — Edit or remove an announcement.

---

## 🚀 Deployment

### Backend Service (Railway)
The backend builds from `backend/Dockerfile`; `backend/railway.json` sets the health check (`GET /`) and restart policy.

1. Create a Railway project and a service from this repository, with **Root Directory** set to `backend`.
2. Add every variable from the backend `.env` above under **Variables**. Do not set `PORT`: Railway injects it.
3. Deploy, then open **Settings → Networking → Generate Domain**.
4. Point the frontend's `VITE_BACKEND_URL` at `https://<that-domain>/api` and redeploy the frontend.

Or deploy straight from your machine with the Railway CLI:
```sh
cd backend
railway link
railway up
```

`backend/fly.toml` is kept for anyone who prefers Fly.io (`fly deploy` from `backend/`).

### Frontend Client (Vercel / Netlify)
Connect your repository and point the build configuration to the `frontend/` folder:
*   **Build Command:** `npm run build`
*   **Output Directory:** `dist`
*   **Build Environment Variable:** `VITE_BACKEND_URL=https://your-backend-api.com/api`

---

## 🎨 README Artwork
The banner and diagrams in `docs/readme/` are rendered from code with [Satori](https://github.com/vercel/satori). Edit `scripts/readme-art/generate.mjs`, then:
```sh
cd scripts/readme-art
npm install
npm run build
```

---

## 🤝 Contributing
1. Fork the Repository.
2. Create your Feature Branch (`git checkout -b feature/AmazingFeature`).
3. Commit your changes (`git commit -m 'Add some AmazingFeature'`).
4. Push to the Branch (`git push origin feature/AmazingFeature`).
5. Open a Pull Request.

---

## 🏅 Credits

- Developed by [lyaxsho](https://www.github.com/lyaxsho) // [contact@lyaxsh.com](mailto:contact@lyaxsh.com) 
- Assisted by [Tanmay Singh](https://www.github.com/tanmaysingh3856) // [tanmaysingh3856@gmail.com](mailto:tanmaysingh3856@gmail.com)

