import './env.js'; // Must be first — loads .env before other modules
import './logRedact.js'; // Scrub tokens from every log line (axios errors print the bot token)
import { startFleetTelemetry } from './fleetTelemetry.js';
import { patchGramJsCrypto } from './wasmIge.js';
patchGramJsCrypto();

const isDev = process.env.NODE_ENV !== 'production';
console.log(`[VoidBox] Mode: ${isDev ? 'Development' : 'Production'}`);

// Prevent GramJS background TIMEOUT errors from crashing the process
process.on('unhandledRejection', (reason: any) => {
  const msg = reason?.message || String(reason);
  if (msg.includes('TIMEOUT')) {
    // Completely silent for TIMEOUTs as they are normal update loop keep-alive drops
    return;
  }
  console.error('[FATAL] Unhandled rejection:', reason);
});

// Prevent GramJS uncaught background exceptions from crashing the process
process.on('uncaughtException', (err: any) => {
  const msg = err?.message || String(err);
  const isSuppressed = msg.includes('AUTH_KEY') || 
                       msg.includes('SESSION') || 
                       msg.includes('TIMEOUT') || 
                       /\btelegram\b/i.test(msg);
  if (isSuppressed) {
    console.warn('[uncaughtException] Suppressed background exception:', err);
    return;
  }
  console.error('[FATAL] Uncaught exception:', err);
  process.exit(1);
});
import express from 'express';
import fileUpload from 'express-fileupload';
import cors from 'cors';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import pkg from 'body-parser';
import os from 'os';
import path from 'path';
const { json } = pkg;
const UPLOAD_TEMP_DIR_PATH = process.env.UPLOAD_TEMP_DIR || path.join(os.tmpdir(), 'voidbox_uploads');
import router, { isMediaRead } from './routes.js';
import resumableRouter, { recoverInterruptedUploads } from './resumableUpload.js';
import tokensRouter, { patAuth } from './apiTokens.js';
import trashRouter, { startTrashClock, sweepTrash } from './trash.js';
import foldersRouter, { migrateLegacyFolders, isInternalRead } from './folders.js';
import extractRouter from './extract.js';
import organizeRouter from './organize.js';
import vaultRouter from './vault.js';
import shareLinksRouter, { openLinkedDrops } from './shareLinks.js';
import telegramSyncRouter, { syncActiveUsers } from './telegramSync.js';
import openapiRouter from './openapi.js';
import { idempotency } from './idempotency.js';
import { mediaLibraryRouter } from './mediaLibrary.js';
import authRouter from './auth.js';
import adminRouter, { requireAdmin } from './admin.js';
import { connectDB } from './db.js';
import { dropExpiredParkedPushes } from './telegramPush.js';
import { cleanupExpiredFiles, cleanStaleTempFiles, sweepRequestTempFiles } from './cron.js';
import remoteUploadRouter from './remoteUpload.js';
import { trackDownload, downloadProgress, transferPollLimiter } from './downloadProgress.js';
import { standardUploadQueue } from './uploadQueue.js';
import { MAX_UPLOAD_BYTES } from './telegramPool.js';

const app = express();
const PORT = process.env.PORT || 4000;

// One proxy hop in front (Caddy on the VM)
app.set('trust proxy', 1);
// Plain-string query values only: 'extended' parsing turns ?token[$ne]=x into a Mongo operator.
app.set('query parser', 'simple');

const allowedOrigins = process.env.FRONTEND_URL
  ? process.env.FRONTEND_URL.split(',').map(s => s.trim())
  : ['http://localhost:5173', 'http://localhost:4173'];
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.some(o => origin.startsWith(o))) return cb(null, true);
    cb(new Error(`CORS: origin ${origin} not allowed`));
  },
  credentials: true,
}));
// Gzip JSON and text answers (file lists, file info). File bytes and the SSE stream are left alone:
// files are mostly already compressed and are streamed, and SSE must flush every event.
app.use(compression({
  threshold: 1024,
  filter: (req, res) => {
    const type = String(res.getHeader('Content-Type') || '');
    return /^(application\/json|text\/(plain|html|css))/.test(type) && !req.path.includes('/download') && compression.filter(req, res);
  },
}));
app.use(json());
app.use(fileUpload({
  // Whole-upload ceiling (temp disk). Files above Telegram's per-file limit are stored in parts.
  limits: { fileSize: MAX_UPLOAD_BYTES },
  useTempFiles: true,
  tempFileDir: UPLOAD_TEMP_DIR_PATH,
  abortOnLimit: true,
}));
// A multipart file lands on disk before any route runs. Delete it when the request ends unless
// the upload handler handed it to a background upload (401, 413, 429, aborted, wrong route...).
app.use(sweepRequestTempFiles);
// Personal access tokens (vbp_…): checked + scoped here, then routes see the owner's short-lived JWT.
app.use('/api', patAuth);
app.use('/api', idempotency);

// Timeout for all requests:
// - Upload / Download endpoints: 2h (covers large file transfers; Telegram stream runs in background)
// - All other endpoints: 30s
app.use((req, res, next) => {
  const isLargeTransfer = req.path.includes('/upload') || req.path.includes('/download');
  const timeoutMs = isLargeTransfer ? 2 * 60 * 60 * 1000 : 30 * 1000;
  res.setTimeout(timeoutMs, () => {
    if (!res.headersSent) res.status(408).json({ error: 'Request timed out.' });
  });
  next();
});

// Rate limiting middleware — relaxed in development
app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isDev ? 10_000 : 300,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => {
    const url = req.originalUrl || req.url || '';
    // Previews, thumbnails and video ranges have their own per-minute limiter in routes.ts.
    const apiPath = url.split('?')[0].replace(/^\/api(?=\/)/, '');
    // Resumable chunks (one file = many PUTs) have their own per-minute limiter in resumableUpload.ts;
    // starting and completing a resumable upload still count here, like one POST /upload.
    const resumableChunk = req.method === 'PUT' && apiPath.startsWith('/upload/resumable/');
    const linkBytes = req.method === 'GET' && /^\/s\/[0-9a-f]{32}\/download$/.test(apiPath); // own per-minute limiter
    // The transfer center asks every few seconds while something moves; both have their own per-minute limiter.
    const transferPoll = req.method === 'GET' && (apiPath === '/upload/url' || apiPath === '/download-progress');
    return transferPoll || url.includes('/upload-progress/') || url.includes('/mydrops') || resumableChunk || linkBytes || isMediaRead(req.method, apiPath) || isInternalRead(req);
  },
}));

// Tighter rate limit on auth endpoints that trigger Telegram API calls
const authSensitiveLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isDev ? 10_000 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please wait 15 minutes and try again.' },
});
app.use('/api/auth/link-telegram/sendCode', authSensitiveLimiter);
app.use('/api/auth/link-telegram/verify', authSensitiveLimiter);
app.post('/api/auth/link-telegram/qr', rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isDev ? 10_000 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many codes requested. Wait 15 minutes, or use your phone number.' },
}));
app.use('/api/auth/login', rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isDev ? 10_000 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please wait 15 minutes.' },
}));

app.use('/api/auth/email-code/verify', rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isDev ? 10_000 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many code attempts. Please wait 15 minutes.' },
}));
// Each call emails a new code: cap it so nobody can spam an inbox.
const emailCodeSendLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isDev ? 10_000 : 8,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many codes requested. Please wait 15 minutes.' },
});
app.use('/api/auth/magic-link/request', emailCodeSendLimiter);
app.use('/api/auth/resend-verification', emailCodeSendLimiter);

app.use('/api/auth', authRouter);
app.use('/api/admin', adminRouter);
app.use('/api/tokens', tokensRouter);
app.use('/api', trackDownload);
app.get('/api/download-progress', transferPollLimiter, downloadProgress);
app.use('/api', resumableRouter);
app.use('/api', remoteUploadRouter);
app.use('/api', trashRouter);
app.use('/api', foldersRouter);
app.use('/api', organizeRouter);
app.use('/api', vaultRouter);
app.use('/api', extractRouter);
app.use('/api', mediaLibraryRouter);
app.use('/api', shareLinksRouter);
app.use('/api', telegramSyncRouter);
app.use('/api', openapiRouter);
app.use('/api', router);

app.get('/', (req, res) => {
  res.send('VoidBox backend is running.');
});

// Live diagnostics: queue state + memory pressure
app.get('/api/queue-stats', requireAdmin, (req, res) => {
  const totalMem = os.totalmem();
  const freeMem  = os.freemem();
  const usedMem  = totalMem - freeMem;
  res.json({
    queue: standardUploadQueue.getStats(),
    memory: {
      totalMB:  +(totalMem / 1024 / 1024).toFixed(1),
      usedMB:   +(usedMem  / 1024 / 1024).toFixed(1),
      freeMB:   +(freeMem  / 1024 / 1024).toFixed(1),
      usedPct:  +((usedMem / totalMem) * 100).toFixed(1),
    },
    process: {
      rssMB:        +(process.memoryUsage().rss        / 1024 / 1024).toFixed(1),
      heapUsedMB:   +(process.memoryUsage().heapUsed   / 1024 / 1024).toFixed(1),
      heapTotalMB:  +(process.memoryUsage().heapTotal  / 1024 / 1024).toFixed(1),
    },
  });
});

// Connect to MongoDB and start server
connectDB()
  .then(async () => {
    if (!isDev) startFleetTelemetry();
    // Before listening, and not caught: a half-done run must not meet owners already using Restricted.
    const opened = await openLinkedDrops();
    if (opened) console.log(`[boot] ${opened} restricted drop(s) with working links now say "Only links you made"`);
    // Pushes to Telegram still "pending"/"uploading" at boot were cut off by the last process (deploy,
    // crash). If their temp file survived they continue from the last part Telegram confirmed; if not,
    // they are discarded like any failed upload (a resumable session with all its bytes can be completed again).
    const migrated = await migrateLegacyFolders().catch((err) => { console.error('[boot] folder migration failed:', err); return 0; });
    if (migrated) console.log(`[boot] moved ${migrated} drop(s) from flat folders into the folder tree`);
    await dropExpiredParkedPushes().catch((err) => console.error('[boot] could not drop expired parked uploads:', err)); // before they start again
    const stuck = await recoverInterruptedUploads()
      .catch((err) => { console.error('[boot] could not clean up interrupted uploads:', err); return null; });
    if (stuck?.discarded || stuck?.resumable || stuck?.resumed) {
      console.warn(`[boot] uploads interrupted by the last restart: ${stuck.resumed} resumed from the last stored part, ${stuck.discarded} discarded, ${stuck.resumable} kept resumable`);
    }
    const onListening = () => {
      console.log(`VoidBox backend listening on port ${PORT}`);
    };
    const server = process.env.VOIDBOX_LOCAL_UPLOAD_DIR ? app.listen(Number(PORT), 'localhost', onListening) : app.listen(PORT, onListening);
    server.requestTimeout = 4 * 60 * 60 * 1000; // 4 hours for large file uploads
    server.headersTimeout = 4 * 60 * 60 * 1000 + 60 * 1000; // slightly larger than requestTimeout

    const handleShutdown = (signal: string) => {
      console.log(`[shutdown] ${signal} received, closing server gracefully...`);
      server.close(() => {
        console.log('[shutdown] server closed');
        process.exit(0);
      });
      // Give in-flight uploads up to 120 seconds to finish before force-exiting
      setTimeout(() => {
        console.error('[shutdown] force exiting after 120s timeout');
        process.exit(1);
      }, 120_000);
    };

    process.on('SIGINT', () => handleShutdown('SIGINT'));
    process.on('SIGTERM', () => handleShutdown('SIGTERM'));

    // Run expired-file cleanup every minute (disabled in dev to prevent session conflicts)
    await startTrashClock().catch((err) => console.error('[trash] clock:', err));
    if (!isDev) {
      void sweepTrash();
      setInterval(() => void sweepTrash(), 60 * 1000);
      cleanupExpiredFiles().catch(err => console.error('[cron] initial cleanup error:', err));
      setInterval(() => {
        cleanupExpiredFiles().catch(err => console.error('[cron] cleanup error:', err));
      }, 60 * 1000);
      let syncing = false;
      setInterval(() => {
        if (syncing) return;
        syncing = true;
        syncActiveUsers().catch(err => console.error('[tg-sync] cron error:', err)).finally(() => { syncing = false; });
      }, 30 * 60 * 1000);
    }

    // ── Stale temp-file janitor (cron.ts) ─────────────────────────────────────
    // Uploads parked over 24 h, orphaned multipart temp files older than 3 h, and resumable sessions untouched for 24 h.
    const janitor = () => dropExpiredParkedPushes().then(() => cleanStaleTempFiles(UPLOAD_TEMP_DIR_PATH)).catch((err) => console.error('[temp-janitor] error:', err));
    janitor(); // run once at startup
    setInterval(janitor, 5 * 60 * 1000); // then every 5 min

    // ── Adaptive concurrency scaler ───────────────────────────────────────────
    // Watches system RSS every 10 s and scales upload workers between 1 and the
    // configured max to keep RAM comfortably below 85% of total system memory.
    //
    //   ≥ 85 % RSS  → step down 1 worker  (down to min 1)
    //   < 65 % RSS  → step up  1 worker   (up to configured max)
    //   65–85 %     → hold current level
    // ─────────────────────────────────────────────────────────────────────────
    const MEM_HIGH_PCT  = 0.85; // scale-down threshold
    const MEM_LOW_PCT   = 0.65; // scale-up threshold
    const MAX_WORKERS   = parseInt(process.env.STANDARD_UPLOAD_CONCURRENCY || '4', 10);
    const totalMem      = os.totalmem();

    setInterval(() => {
      const usedMem  = process.memoryUsage().rss;
      const usedPct  = usedMem / totalMem;
      const current  = standardUploadQueue.getConcurrency();
      const stats    = standardUploadQueue.getStats();

      if (usedPct >= MEM_HIGH_PCT && current > 1) {
        const next = current - 1;
        standardUploadQueue.setConcurrency(next);
        console.log(
          `[mem-scaler] RAM ${(usedPct * 100).toFixed(1)}% ≥ ${MEM_HIGH_PCT * 100}% → workers ${current} → ${next}` +
          ` (running=${stats.running} waiting=${stats.waiting})`
        );
      } else if (usedPct < MEM_LOW_PCT && current < MAX_WORKERS) {
        const next = current + 1;
        standardUploadQueue.setConcurrency(next);
        console.log(
          `[mem-scaler] RAM ${(usedPct * 100).toFixed(1)}% < ${MEM_LOW_PCT * 100}% → workers ${current} → ${next}` +
          ` (running=${stats.running} waiting=${stats.waiting})`
        );
      } else {
        // Quiet heartbeat every 60 s (log once every 6 intervals)
        if (Math.floor(Date.now() / 10000) % 6 === 0) {
          console.log(
            `[mem-scaler] RAM ${(usedPct * 100).toFixed(1)}% — workers steady at ${current}` +
            ` (running=${stats.running} waiting=${stats.waiting})`
          );
        }
      }
    }, 10_000);
  })
  .catch((err) => {
    console.error('Failed to connect to MongoDB:', err);
    process.exit(1);
  });

