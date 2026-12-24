/** Something that signing out would lose. The page that has it says so here; App asks before every sign-out. */
export interface UnsavedNote {
  title: string;
  /** All of it, to copy. */
  text: string;
  folder: string;
  locked: boolean;
  /** Unlocks if it has to, then saves. '' when saved, null when the unlocking was called off, else what went wrong. */
  save: () => Promise<string | null>;
}
type Look = () => Promise<UnsavedNote | null>;
let look: Look | null = null;

/** Returns how to stop. */
export function guardSignOut(fn: Look) { look = fn; return () => { if (look === fn) look = null; }; }
export async function unsavedNote(): Promise<UnsavedNote | null> {
  try { return look ? await look() : null; } catch { return null; } // never stands between somebody and signing out
}
