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
import authRouter from './auth.js';
import adminRouter, { requireAdmin } from './admin.js';
import { connectDB } from './db.js';
import { File } from './models.js';
import { cleanupExpiredFiles } from './cron.js';
import { standardUploadQueue } from './uploadQueue.js';
import { getActiveTempPaths } from './bgUploadStore.js';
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
    return url.includes('/upload-progress/') || url.includes('/mydrops') || isMediaRead(req.method, apiPath);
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
    // Background uploads live in this process only: any still "pending"/"uploading" at boot died with
    // the last process (deploy, crash). Mark them failed so the app stops waiting on them forever.
    const stuck = await File.updateMany(
      { tg_upload_status: { $in: ['pending', 'uploading'] } },
      { $set: { tg_upload_status: 'failed' }, $unset: { bg_upload_id: '' } },
    ).catch((err) => { console.error('[boot] could not reset stuck uploads:', err); return null; });
    if (stuck?.modifiedCount) console.warn(`[boot] ${stuck.modifiedCount} upload(s) interrupted by the last restart marked failed`);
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
    if (!isDev) {
      cleanupExpiredFiles().catch(err => console.error('[cron] initial cleanup error:', err));
      setInterval(() => {
        cleanupExpiredFiles().catch(err => console.error('[cron] cleanup error:', err));
      }, 60 * 1000);
    }

    // ── Stale temp-file janitor ───────────────────────────────────────────────
    // Safety net for orphaned upload temp files (e.g. from crashed connections).
    // express-fileupload's finally{} should clean them, but this is a backstop.
    const TEMP_DIR = UPLOAD_TEMP_DIR_PATH;
    const STALE_MS = 3 * 60 * 60 * 1000; // 3 hours — safe for large uploads, clean orphans
    async function cleanStaleTempFiles() {
      try {
        const { readdir, stat, unlink } = await import('fs/promises');
        // Skip any temp files that belong to active background uploads
        const activePaths = getActiveTempPaths();
        const files = await readdir(TEMP_DIR).catch(() => [] as string[]);
        const now = Date.now();
        let removed = 0;
        for (const f of files) {
          const fp = `${TEMP_DIR}/${f}`;
          // Never delete a file that a background upload is currently using
          if (activePaths.has(fp)) continue;
          const st = await stat(fp).catch(() => null);
          if (st && now - st.mtimeMs > STALE_MS) {
            await unlink(fp).catch(() => {});
            removed++;
          }
        }
        if (removed > 0) console.log(`[temp-janitor] removed ${removed} stale file(s) from ${TEMP_DIR}`);
      } catch (err) {
        console.error('[temp-janitor] error:', err);
      }
    }
    cleanStaleTempFiles(); // run once at startup
    setInterval(cleanStaleTempFiles, 5 * 60 * 1000); // then every 5 min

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

