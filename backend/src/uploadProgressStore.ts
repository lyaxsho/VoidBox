import crypto from 'node:crypto';
import { redact } from './logRedact.js';

export interface UploadProgressEntry {
  totalBytes: number;
  processedBytes: number;
  totalChunks: number;
  processedChunks: number;
  done: boolean;
  /** Set when the storage step failed; the drop was discarded and the app should offer Retry. */
  failed?: boolean;
  error?: string;
  /** network | rate_limit | telegram_rejected | integrity | storage_full | source_gone | auth | unknown */
  errorKind?: string;
  /** Set while a failed attempt waits to be tried again (the drop is kept). */
  retrying?: { kind: string; attempt: number; nextAt: number };
  /** The upload waits (bytes kept) until the user's storage channel works again: the error kind. */
  paused?: string;
}

const store = new Map<string, UploadProgressEntry>();
/** Who uses an id. Progress is read by id alone, so an id has to be hard to guess and can't be taken over. */
const owners = new Map<string, string>();
/** The id the app chose for its upload, or a new one when it is too simple or somebody else's. */
export function claimUploadId(wanted: unknown, userId: string): string {
  const id = typeof wanted === 'string' && /^[\w-]{16,64}$/.test(wanted) && (owners.get(wanted) ?? userId) === userId ? wanted : crypto.randomUUID();
  owners.delete(id); owners.set(id, userId);
  if (owners.size > 20_000) owners.delete(owners.keys().next().value!);
  return id;
}

export function initUploadProgress(
  uploadId: string,
  totalBytes: number,
  totalChunks: number
): void {
  store.set(uploadId, {
    totalBytes,
    processedBytes: 0,
    totalChunks,
    processedChunks: 0,
    done: false,
  });
  // Auto-clean after 3 hours in case client never polls (2GB uploads can take a while)
  setTimeout(() => store.delete(uploadId), 3 * 60 * 60 * 1000).unref();
}

export function updateUploadProgress(uploadId: string, chunkBytes: number): void {
  const entry = store.get(uploadId);
  if (!entry) return;
  entry.processedBytes += chunkBytes;
  entry.processedChunks += 1;
}

export function markUploadDone(uploadId: string): void {
  const entry = store.get(uploadId);
  if (entry) entry.done = true;
}

export function markUploadFailed(uploadId: string, error: string, kind?: string): void {
  const entry = store.get(uploadId);
  // This text is served by the public progress endpoint: never let a token-bearing error through.
  if (entry) { entry.failed = true; entry.error = redact(error); entry.errorKind = kind; delete entry.retrying; }
}

export function setUploadRetrying(uploadId: string, kind: string, attempt: number, nextAt: number): void {
  const entry = store.get(uploadId);
  if (entry) entry.retrying = { kind, attempt, nextAt };
}

export function setUploadPaused(uploadId: string, kind: string): void {
  const entry = store.get(uploadId);
  if (entry) { entry.paused = kind; delete entry.retrying; }
}

export function setUploadProgressBytes(uploadId: string, processedBytes: number): void {
  const entry = store.get(uploadId);
  if (!entry) return;
  entry.processedBytes = processedBytes;
  delete entry.retrying; // bytes moving again
}

export function getUploadProgress(uploadId: string): UploadProgressEntry | null {
  return store.get(uploadId) ?? null;
}
