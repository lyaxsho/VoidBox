/**
 * What the sandboxed preview of somebody's HTML file gets: the file with rules in front. Scripts, forms and
 * new windows are already off (sandbox); this also stops it from loading anything from elsewhere, which would
 * tell the sender who opened it and when. Links would open in a new window, so they do nothing.
 */
const RULES = "default-src 'none'; img-src data:; media-src data:; font-src data:; style-src 'unsafe-inline'";
export const htmlPreview = (html: string) => `<!doctype html><meta http-equiv="Content-Security-Policy" content="${RULES}"><base target="_blank">${html}`;
