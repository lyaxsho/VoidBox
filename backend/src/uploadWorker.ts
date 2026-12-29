/**
 * uploadWorker.ts — runs in a dedicated Node.js Worker Thread.
 *
 * All MTProto AES-IGE encryption runs here on its own OS thread,
 * leaving the main Express thread free to serve health checks and
 * CORS upload-progress polls without starvation.
 *
 * THROTTLE STRATEGY (the real fix for shared-CPU burst exhaustion)
 * ─────────────────────────────────────────────────────────────────
 * On Fly.io shared-cpu, you have a burst credit budget. When it drains
 * (after ~400 MB at full speed), the hypervisor steals CPU and you drop
 * to 1.5 MB/s for the rest of the file.
 *
 * Instead of bursting then throttling, we pace ourselves at exactly
 * SECURE_UPLOAD_RATE_MBPS (off unless set > 0) from the start:
 *
 *   - Pure-JS AES-IGE on Fly shared-cpu: ~80 MB/s at full burst
 *   - 2.5 MB/s = ~3% CPU usage → well under 12.5% sustained baseline
 *   - Burst credits NEVER drain → no steal time for the entire upload
 *   - 1.4 GB at 2.5 MB/s = ~9.5 minutes, consistent speed throughout
 *
 * This is better than 6 MB/s for 400 MB then 1.5 MB/s for 1 GB.
 *
 * Messages to parent:
 *   { type: 'progress', bytes: number }            bytes sent in this run
 *   { type: 'part',     index, info, reconciled? }  one part is stored (record it now: a restart
 *                                                   resumes after the last recorded part)
 *   { type: 'done',     result, parts }
 *   { type: 'error',    message, code? }
 */

import { parentPort, workerData } from 'worker_threads';
import './env.js';
import './logRedact.js'; // the worker has its own console: scrub it too
import { patchGramJsCrypto } from './wasmIge.js';
patchGramJsCrypto();

import { TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
import { ConnectionTCPObfuscated } from 'telegram/network/connection/index.js';
import { sendParts, type SendInput } from './partSender.js';

const { sessionStr, concurrency, ...input } = workerData as SendInput & { sessionStr: string; concurrency: number };

const TG_API_ID = parseInt(process.env.TG_API_ID || '0', 10);
const TG_API_HASH = process.env.TG_API_HASH || '';

async function run() {
  const session = new StringSession(sessionStr);
  const client = new TelegramClient(session, TG_API_ID, TG_API_HASH, {
    connectionRetries: 5,
    connection: ConnectionTCPObfuscated,
  });
  client.setLogLevel('none' as any);
  await client.connect();

  const dcId = (client.session as any).dcId as number;

  // Open the connections in parallel (each is a full handshake, ~0.3-1 s).
  const senders: any[] = await Promise.all(Array.from({ length: concurrency }, async () => {
    const sender = (client as any)._createExportedSender(dcId);
    await (client as any)._connectSender(sender, dcId);
    return sender;
  }));

  let results;
  try {
    results = await sendParts(client, senders, input, (message) => parentPort!.postMessage(message));
  } finally {
    for (const sender of senders) {
      try { await sender.disconnect(); } catch {}
    }
    await client.disconnect().catch(() => {});
  }

  parentPort!.postMessage({ type: 'done', result: results[0], parts: results });
}

run().catch(err => {
  parentPort!.postMessage({ type: 'error', message: err?.errorMessage || err?.message || String(err), code: err?.code });
});
