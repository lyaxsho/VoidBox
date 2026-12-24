/**
 * How a stored file's bytes may leave the server. The type of an upload is whatever its sender said,
 * so only types a browser shows without running anything are passed on; the rest are plain bytes to save.
 */
import type { Response } from 'express';

/** Pictures, sound, video, PDF and plain text. No `+`: the XML-based types (SVG and the like) are documents. */
const SHOWABLE = /^((image|video|audio)\/[a-z0-9][a-z0-9.-]*|application\/pdf|text\/plain)$/;
const SVG = 'image/svg+xml';

/** `inline`: may open in the browser. An SVG keeps its type for <img>, but as an address it only saves. */
export function servedAs(mimetype: string | null | undefined): { type: string; inline: boolean } {
  const type = String(mimetype ?? '').split(';')[0].trim().toLowerCase();
  if (SHOWABLE.test(type)) return { type, inline: true };
  return { type: type === SVG ? SVG : 'application/octet-stream', inline: false };
}

/** Goes on every answer that carries a file's own bytes. */
export function protectBytes(res: Response, type: string): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Browsers' own PDF viewer doesn't work inside a sandbox, and a PDF can't script the page around it.
  if (type !== 'application/pdf') res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src data:; media-src 'self'; style-src 'unsafe-inline'");
}
