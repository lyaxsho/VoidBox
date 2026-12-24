/**
 * Where a waiting file goes. The Upload page shows one "Store in" folder; what it shows as encrypted must
 * never leave this device in the clear, whatever a file in the list was given before.
 */
export interface QueuedFor {
  /** Part of a folder upload: its row names that folder, and it goes there. */
  groupId?: string;
  folderId?: string | null;
  /** Keeps the folder it was queued with. */
  pinned?: boolean;
  /** Fixed at its first try. */
  settings?: unknown;
  /** Queued while an encrypted folder was shown. */
  vaultOnly?: boolean;
}
type Encrypted = (id?: string | null) => boolean;

export function destination(it: QueuedFor, shown: string | null, encrypted: Encrypted): string | null {
  const own = it.groupId || it.settings || it.pinned ? it.folderId ?? null : shown;
  return !it.groupId && encrypted(shown) && !encrypted(own) ? shown : own;
}
/** Another folder was opened: a waiting file stays with the one before, but follows into an encrypted one. */
export const staysBehind = (it: QueuedFor, before: string | null, now: string | null, encrypted: Encrypted) =>
  !it.groupId && !it.settings && !it.pinned && (encrypted(before) || !encrypted(now));
/** It was meant for an encrypted folder that is gone: don't store it readable somewhere else on its own. */
export const lostItsVault = (it: QueuedFor, to: string | null, encrypted: Encrypted) => !!it.vaultOnly && !encrypted(to);
