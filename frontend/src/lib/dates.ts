/** Dates on screen, written the way the reader's browser writes them (order, month names, 12/24 h clock). */
type When = string | number | Date;
/** "5 Dec" / "Dec 5" */
export const shortDate = (d: When) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
/** "5 Dec 2026" / "Dec 5, 2026" */
export const fullDate = (d: When) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
/** The same with the time. */
export const dateTime = (d: When) => new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
