/**
 * The Express app: middleware order, limits and routers. index.ts connects the database and starts it;
 * tests import it on its own.
 */
import './env.js';
import express from 'express';
import cors from 'cors';
import compression from 'compression';
import rateLimit from './rateStore.js';
import pkg from 'body-parser';
import os from 'os';
const { json } = pkg;
import router from './routes.js';
import resumableRouter from './resumableUpload.js';
import tokensRouter, { patAuth } from './apiTokens.js';
import { endedLogins } from './sessions.js';
import trashRouter from './trash.js';
import foldersRouter from './folders.js';
import extractRouter from './extract.js';
import organizeRouter from './organize.js';
import vaultRouter from './vault.js';
import notesRouter from './notes.js';
import shareLinksRouter from './shareLinks.js';
import telegramSyncRouter from './telegramSync.js';
import openapiRouter from './openapi.js';
import { idempotency } from './idempotency.js';
import { mediaLibraryRouter } from './mediaLibrary.js';
import authRouter from './auth.js';
import adminRouter, { requireAdmin } from './admin.js';
import { LOCAL_DEV } from './mode.js';
import { announcementLimiter, generalLimiter, heavyLimiter, libraryLimiter, wrongTokenLimiter } from './rateRules.js';
import { health } from './health.js';
import { uploadBody } from './uploadBody.js';
import { allowedOrigins } from './origins.js';
import remoteUploadRouter from './remoteUpload.js';
import { trackDownload, downloadProgress, transferPollLimiter } from './downloadProgress.js';
import { standardUploadQueue } from './uploadQueue.js';
import { configureProxy } from './proxy.js';

const app = express();

// Plain-string query values only: 'extended' parsing turns ?token[$ne]=x into a Mongo operator.
app.set('query parser', 'simple');
app.disable('x-powered-by');
app.use((_req, res, next) => { res.setHeader('X-Content-Type-Options', 'nosniff'); next(); });
configureProxy(app, process.env.TRUSTED_PROXY_IPS);

const origins = allowedOrigins(process.env.FRONTEND_URL);
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || origins.has(origin)) return cb(null, true);
    cb(null, false); // no CORS headers, so the browser keeps the answer from that page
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

// Before the limits: a checker must get its answer also when somebody uses them up.
app.get('/api/health', health);

// Who is asking, before the limits: they count per account (rateRules.ts).
// Personal access tokens (vbp_…): checked + scoped here, then routes see the owner's short-lived JWT.
app.use('/api', wrongTokenLimiter, patAuth);
app.use('/api', endedLogins);

// Rate limiting middleware — relaxed in development
app.use(generalLimiter);
app.use('/api/notifications', announcementLimiter);

app.use('/api/mydrops', libraryLimiter);
app.post(['/api/mydrops/:slug/copy', '/api/mydrops/:slug/extract', '/api/mydrops/trash/restore', '/api/mydrops/trash/purge', '/api/zip', '/api/folders/tree', '/api/me/organisation/import'], heavyLimiter);
app.get('/api/mydrops/trash', heavyLimiter);

// Tighter rate limit on auth endpoints that trigger Telegram API calls
const authSensitiveLimiter = rateLimit('app.authSensitiveLimiter', {
  windowMs: 15 * 60 * 1000,
  max: LOCAL_DEV ? 10_000 : 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please wait 15 minutes and try again.' },
});
app.use('/api/auth/link-telegram/sendCode', authSensitiveLimiter);
app.use('/api/auth/link-telegram/verify', authSensitiveLimiter);
app.post('/api/auth/link-telegram/qr', rateLimit('app.telegramQr', {
  windowMs: 15 * 60 * 1000,
  max: LOCAL_DEV ? 10_000 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many codes requested. Wait 15 minutes, or use your phone number.' },
}));
app.use('/api/auth/login', rateLimit('app.login', {
  windowMs: 15 * 60 * 1000,
  max: LOCAL_DEV ? 10_000 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please wait 15 minutes.' },
}));

// Per address: a hostel or an office shares one, and codes are the usual way in. Per account see emailCodes.ts.
app.use(['/api/auth/email-code/verify', '/api/auth/confirm'], rateLimit('app.verifyCode', {
  windowMs: 15 * 60 * 1000,
  max: LOCAL_DEV ? 10_000 : 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many code attempts. Please wait 15 minutes.' },
}));
// Each call emails a new code. The caps per inbox and overall are in emailCodes.ts.
const emailCodeSendLimiter = rateLimit('app.emailCodeSendLimiter', {
  windowMs: 15 * 60 * 1000,
  max: LOCAL_DEV ? 10_000 : 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many codes requested. Please wait 15 minutes.' },
});
app.use(['/api/auth/magic-link/request', '/api/auth/resend-verification', '/api/auth/signup', '/api/auth/confirm/code'], emailCodeSendLimiter);

// Bodies are read after the limits above. A multipart one also needs an account first (uploadBody.ts).
app.use(json());
app.use(uploadBody);
app.use('/api', idempotency);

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
app.use('/api', notesRouter);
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
