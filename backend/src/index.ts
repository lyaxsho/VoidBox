import './env.js'; // Must be first — loads .env before other modules
import { LOCAL_DEV } from './mode.js';
import './logRedact.js'; // Scrub tokens from every log line (axios errors print the bot token)
import { startFleetTelemetry } from './fleetTelemetry.js';
import { patchGramJsCrypto } from './wasmIge.js';
patchGramJsCrypto();

// Without the flag these files would go to the real storage bot instead of the folder.
if (process.env.VOIDBOX_LOCAL_UPLOAD_DIR && !LOCAL_DEV && process.env.NODE_ENV !== 'production') {
  throw new Error('VOIDBOX_LOCAL_UPLOAD_DIR needs VOIDBOX_LOCAL_DEV=1.');
}
console.log(`[VoidBox] Mode: ${LOCAL_DEV ? 'Development' : 'Production'}`);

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
import os from 'os';
import app from './app.js';
import { UPLOAD_TEMP_DIR_PATH } from './uploadBody.js';
import { recoverInterruptedUploads } from './resumableUpload.js';
import { finishSaves, purgeVersions } from './noteStore.js';
import { startTrashClock, sweepTrash } from './trash.js';
import { migrateLegacyFolders } from './folders.js';
import { expireOldLinks } from './auth.js';
import { giveVersions } from './apiTokens.js';
import { openLinkedDrops } from './shareLinks.js';
import { syncActiveUsers } from './telegramSync.js';
import { connectDB } from './db.js';
import { dropExpiredParkedPushes } from './telegramPush.js';
import { cleanupExpiredFiles, cleanStaleTempFiles } from './cron.js';
import { standardUploadQueue } from './uploadQueue.js';
import { startBeating, stopBeating } from './workers.js';

const PORT = process.env.PORT || 4000;
/** Unset: every interface (in Docker only the proxy reaches the port), or this computer only in local
 *  development. Without a container, set 127.0.0.1. */
const LISTEN_HOST = process.env.LISTEN_HOST || (LOCAL_DEV ? 'localhost' : undefined);

// Connect to MongoDB and start server
connectDB()
  .then(async () => {
    if (!LOCAL_DEV) startFleetTelemetry();
    // Before listening, and not caught: a half-done run must not meet owners already using Restricted.
    const opened = await openLinkedDrops();
    if (opened) console.log(`[boot] ${opened} restricted drop(s) with working links now say "Only links you made"`);
    const tokens = await giveVersions().catch((err) => { console.error('[boot] could not give older API tokens a version:', err); return 0; });
    if (tokens) console.log(`[boot] ${tokens} API token(s) now carry their account's version`);
    await expireOldLinks().catch((err) => console.error('[boot] could not clear old link tokens:', err));
    // Pushes to Telegram still "pending"/"uploading" at boot were cut off by the last process (deploy,
    // crash). If their temp file survived they continue from the last part Telegram confirmed; if not,
    // they are discarded like any failed upload (a resumable session with all its bytes can be completed again).
    const migrated = await migrateLegacyFolders().catch((err) => { console.error('[boot] folder migration failed:', err); return 0; });
    if (migrated) console.log(`[boot] moved ${migrated} drop(s) from flat folders into the folder tree`);
    await dropExpiredParkedPushes().catch((err) => console.error('[boot] could not drop expired parked uploads:', err)); // before they start again
    await startBeating(); // before the first upload has this worker's name on it
    const recover = async (boot = false) => {
      const stuck = await recoverInterruptedUploads(boot)
        .catch((err) => { console.error('[recovery] could not clean up interrupted uploads:', err); return null; });
      if (stuck?.discarded || stuck?.resumable || stuck?.resumed) {
        console.warn(`[recovery] uploads a stopped worker left: ${stuck.resumed} resumed from the last stored part, ${stuck.discarded} discarded, ${stuck.resumable} kept resumable`);
      }
    };
    await recover(true);
    // A worker that crashed looks alive for a moment, also to its own replacement.
    let recovering = false;
    setInterval(() => {
      if (recovering) return;
      recovering = true;
      void recover().finally(() => { recovering = false; });
    }, 15_000);
    const onListening = () => {
      console.log(`VoidBox backend listening on port ${PORT}`);
    };
    const server = LISTEN_HOST ? app.listen(Number(PORT), LISTEN_HOST, onListening) : app.listen(PORT, onListening);
    server.requestTimeout = 4 * 60 * 60 * 1000; // 4 hours for large file uploads
    server.headersTimeout = 4 * 60 * 60 * 1000 + 60 * 1000; // slightly larger than requestTimeout

    const handleShutdown = (signal: string) => {
      console.log(`[shutdown] ${signal} received, closing server gracefully...`);
      const leave = (code: number) => {
        setTimeout(() => process.exit(code), 3000); // the database may be gone too
        void stopBeating().catch(() => {}).finally(() => process.exit(code));
      };
      server.close(() => {
        console.log('[shutdown] server closed');
        leave(0);
      });
      // Give in-flight uploads up to 120 seconds to finish before force-exiting
      setTimeout(() => {
        console.error('[shutdown] force exiting after 120s timeout');
        leave(1);
      }, 120_000);
    };

    process.on('SIGINT', () => handleShutdown('SIGINT'));
    process.on('SIGTERM', () => handleShutdown('SIGTERM'));

    // Run expired-file cleanup every minute (disabled in dev to prevent session conflicts)
    void finishSaves().catch((err) => console.error('[notes] saves:', err));
    await startTrashClock().catch((err) => console.error('[trash] clock:', err));
    if (!LOCAL_DEV) {
      void sweepTrash();
      setInterval(() => void sweepTrash(), 60 * 1000);
      cleanupExpiredFiles().catch(err => console.error('[cron] initial cleanup error:', err));
      setInterval(() => {
        cleanupExpiredFiles().catch(err => console.error('[cron] cleanup error:', err));
      }, 60 * 1000);
      const oldVersions = () => purgeVersions().catch((err) => console.error('[notes] versions:', err));
      void oldVersions();
      setInterval(oldVersions, 60 * 60 * 1000);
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

