/** The website, for sending a browser from the API to one of its pages. */
export const siteUrl = (path: string) => [...allowedOrigins(process.env.FRONTEND_URL)][0] + path;

/** The sites whose pages may call the API with credentials, from FRONTEND_URL (comma-separated). */
export function allowedOrigins(setting: string | undefined): Set<string> {
  const list = (setting ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const out = new Set<string>();
  for (const s of list.length ? list : ['http://localhost:5173', 'http://localhost:4173']) {
    try { out.add(new URL(s).origin); } catch { console.warn(`[cors] FRONTEND_URL has an entry that is not a web address: ${s}`); }
  }
  return out;
}
