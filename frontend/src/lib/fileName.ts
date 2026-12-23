/** Checks a file name typed by the user (Rename), before the server cleans it. */
export const MAX_FILE_NAME = 200; // the server cuts longer names

/** One line, single spaces: what the server stores. */
export const tidyName = (name: string) => name.replace(/\s+/g, ' ').trim();

/** Why this name can't be used, or null. */
export function nameProblem(name: string): string | null {
  if (/[/\\]/.test(name)) return 'A name can’t contain / or \\';
  if (tidyName(name).length > MAX_FILE_NAME) return `A name can have up to ${MAX_FILE_NAME} characters. This one has ${tidyName(name).length}.`;
  return null;
}

/** ".pdf", or '' when there is none ("notes", ".env", "plan v1.2"). */
export function extensionOf(name: string): string {
  const m = /[^.](\.[a-z0-9]{1,10})$/i.exec(name.trim());
  return m && /[a-z]/i.test(m[1]) ? m[1].toLowerCase() : '';
}

/** Set when renaming would change or drop the file type. */
export function typeChange(from: string, to: string): { from: string; to: string } | null {
  const a = extensionOf(from), b = extensionOf(to);
  return a && a !== b ? { from: a, to: b } : null;
}
