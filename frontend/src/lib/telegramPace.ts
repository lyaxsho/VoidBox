/** How the import and sync calls repeat: never in a tight loop, and never without an end. */

/** This many answers in a row without anything new, and the work stops. */
export const STUCK_AFTER = 50;
const LONGEST = 3600;

/** Seconds until the next call: what Telegram asks for, or a pause when nothing was done. */
export function nextWait(retryAfter: unknown, answered: number): number {
  const asked = Number(retryAfter);
  if (retryAfter != null && Number.isFinite(asked) && asked > 0) return Math.min(LONGEST, Math.max(1, asked));
  return answered ? 0 : 5;
}
