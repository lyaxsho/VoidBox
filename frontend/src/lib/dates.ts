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
