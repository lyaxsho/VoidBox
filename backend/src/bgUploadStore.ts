/**
 * bgUploadStore.ts
 *
 * In-memory registry of active background Telegram uploads.
 *
 * Purpose:
 *  1. Stale-file janitor reads this to skip deleting temp files that are
 *     still being uploaded.
 *  2. Download endpoint checks this to confirm a temp file is still valid
 *     and available for streaming.
 *  3. Startup recovery iterates this to detect any uploads that somehow
 *     got lost (should never happen, but belt-and-suspenders).
 */

export interface BgUploadEntry {
  slug: string;
  tempPath: string;
  uploadId: string;
  startedAt: number;
  status: 'uploading' | 'done' | 'failed';
}

const store = new Map<string, BgUploadEntry>(); // keyed by slug

export function registerBgUpload(slug: string, tempPath: string, uploadId: string): void {
  store.set(slug, {
    slug,
    tempPath,
    uploadId,
    startedAt: Date.now(),
    status: 'uploading',
  });
}

export function completeBgUpload(slug: string): void {
  const entry = store.get(slug);
  if (entry) {
    entry.status = 'done';
    // Remove from store after a short grace period (frontend may still be
    // polling for the done state)
    setTimeout(() => store.delete(slug), 30_000);
  }
}

export function failBgUpload(slug: string): void {
  const entry = store.get(slug);
  if (entry) {
    entry.status = 'failed';
    // Keep in store for 10 minutes so UI can surface the error
    setTimeout(() => store.delete(slug), 10 * 60_000);
  }
}

export function getBgUpload(slug: string): BgUploadEntry | undefined {
  return store.get(slug);
}

/** Returns the set of temp file paths that are currently in active use. */
export function getActiveTempPaths(): Set<string> {
  const paths = new Set<string>();
  for (const entry of store.values()) {
    if (entry.status === 'uploading') {
      paths.add(entry.tempPath);
    }
  }
  return paths;
}

/** Returns all entries that are still uploading (for diagnostics / queue stats). */
export function getActiveUploads(): BgUploadEntry[] {
  return [...store.values()].filter(e => e.status === 'uploading');
}
