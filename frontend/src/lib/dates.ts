/** Dates on screen, written the way the reader's browser writes them (order, month names, 12/24 h clock). */
type When = string | number | Date;
/** "5 Dec" / "Dec 5" */
export const shortDate = (d: When) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
/** "5 Dec 2026" / "Dec 5, 2026" */
export const fullDate = (d: When) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
/** The same with the time. */
export const dateTime = (d: When) => new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
/** "just now", "5 min ago", "3 h ago", "Yesterday", "12 days ago", then the date. */
export function ago(d: string | Date | undefined): string {
  if (!d) return '';
  const ms = Date.now() - new Date(d).getTime();
  const m = Math.round(ms / 60000), h = Math.round(ms / 3600000), days = Math.round(ms / 86400000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (h < 24) return `${h} h ago`;
  if (days === 1) return 'Yesterday';
  if (days < 30) return `${days} days ago`;
  return shortDate(d);
}
const time = (d: When) => new Date(d).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
/** 0 = today, 1 = yesterday, by the reader's own midnight. */
export const daysAgo = (d: When, now: When = Date.now()) => Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000);
/** "Today, 12:20 PM", "Yesterday, 9:14 PM", then "Dec 24, 2:19 AM" (with the year when it is another one). */
export function dayTime(d: When): string {
  const n = daysAgo(d);
  if (n === 0) return `Today, ${time(d)}`;
  if (n === 1) return `Yesterday, ${time(d)}`;
  return `${new Date(d).getFullYear() === new Date().getFullYear() ? shortDate(d) : fullDate(d)}, ${time(d)}`;
}
/** The same inside a sentence: "today, 12:20 PM". */
export const dayTimeIn = (d: When) => { const s = dayTime(d); return daysAgo(d) < 2 ? s[0].toLowerCase() + s.slice(1) : s; };
/** Only the clock when it was today. */
export const clockOrDay = (d: When) => (daysAgo(d) === 0 ? time(d) : dayTimeIn(d));
/** For cards: "today", "yesterday", "3 days ago", then the date. */
export function agoDay(d: When): string {
  const n = daysAgo(d);
  return n <= 0 ? 'today' : n === 1 ? 'yesterday' : n < 30 ? `${n} days ago` : new Date(d).getFullYear() === new Date().getFullYear() ? shortDate(d) : fullDate(d);
}
/** When a note was last written: "Edited today", or the day it was made. */
export const noteDay = (f: { edited_at?: string | null; created_at?: string | Date; uploadedAt?: string | Date }) => (f.edited_at ? `Edited ${agoDay(f.edited_at)}` : agoDay(f.created_at || f.uploadedAt || Date.now()));
