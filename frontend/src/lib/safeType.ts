/** Types a browser shows without running anything in them (backend/src/safeServe.ts has the same list). */
const SHOWABLE = /^((image|video|audio)\/[a-z0-9][a-z0-9.-]*|application\/pdf|text\/plain)$/;
const plain = (type: string | null | undefined) => (type ?? '').split(';')[0].trim().toLowerCase();

export const isShowable = (type: string | null | undefined) => SHOWABLE.test(plain(type));
/** For a Blob made from a file's own bytes: its address belongs to the app, so nothing in it may open as a page. */
export const blobType = (type: string | null | undefined) => (isShowable(type) ? plain(type) : 'application/octet-stream');
/** PDFs and pictures get an Open button. Not SVG: it is a document that can carry scripts. */
export const opensInTab = (type: string | null | undefined) => isShowable(type) && /^(image\/|application\/pdf$)/.test(plain(type));
