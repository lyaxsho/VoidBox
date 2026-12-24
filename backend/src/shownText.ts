/**
 * Names people type and others read. Control characters could break a line or a terminal, and the
 * direction overrides make "gpj.exe" read as "exe.jpg", so neither is kept. Ordinary right-to-left text
 * needs none of them.
 */
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;
export const shownText = (v: unknown): string => String(v ?? '').replace(HIDDEN, ' ').trim();
/** A file's name: also without path separators. */
export const shownName = (v: unknown): string => shownText(String(v ?? '').replace(/[/\\]/g, ' ')).replace(/\s+/g, ' ').slice(0, 200);
