/**
 * The Express app: middleware order, limits and routers. index.ts connects the database and starts it;
 * tests import it on its own.
 */
import './env.js';
import express from 'express';
import fileUpload from 'express-fileupload';
import cors from 'cors';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import pkg from 'body-parser';
import os from 'os';
import path from 'path';
const { json } = pkg;
export const UPLOAD_TEMP_DIR_PATH = process.env.UPLOAD_TEMP_DIR || path.join(os.tmpdir(), 'voidbox_uploads');
import router, { isMediaRead } from './routes.js';
import resumableRouter from './resumableUpload.js';
import tokensRouter, { patAuth } from './apiTokens.js';
import trashRouter from './trash.js';
import foldersRouter, { isInternalRead } from './folders.js';
import extractRouter from './extract.js';
import organizeRouter from './organize.js';
import vaultRouter from './vault.js';
import shareLinksRouter from './shareLinks.js';
import telegramSyncRouter from './telegramSync.js';
import openapiRouter from './openapi.js';
import { idempotency } from './idempotency.js';
import { mediaLibraryRouter } from './mediaLibrary.js';
import authRouter from './auth.js';
import adminRouter, { requireAdmin } from './admin.js';
import { sweepRequestTempFiles } from './cron.js';
import remoteUploadRouter from './remoteUpload.js';
import { trackDownload, downloadProgress, transferPollLimiter } from './downloadProgress.js';
import { standardUploadQueue } from './uploadQueue.js';
import { MAX_UPLOAD_BYTES } from './telegramPool.js';

const isDev = process.env.NODE_ENV !== 'production';
const app = express();

// One proxy hop in front (Caddy on the VM)
app.set('trust proxy', 1);
// Plain-string query values only: 'extended' parsing turns ?token[$ne]=x into a Mongo operator.
app.set('query parser', 'simple');
app.disable('x-powered-by');
app.use((_req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); next(); });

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

export default app;
