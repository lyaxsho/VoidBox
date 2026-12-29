import type { Response } from 'express';

/** A bounded signature check on the actual source, never a second download or a whole-file buffer.
 * This identifies common containers. It doesn't decode or certify the rest of an uploaded file. */
export const PREFIX_BYTES = 512;
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const JPEG = Buffer.from('ffd8ff', 'hex');
const EBML = Buffer.from('1a45dfa3', 'hex');

function matches(type: string, bytes: Buffer, size: number): boolean {
  const b = bytes.subarray(0, PREFIX_BYTES);
  if (!b.length || b.subarray(0, 5).toString('latin1') === '%PDF-') return false;
  const at = (offset: number, value: string) => b.toString('latin1', offset, offset + value.length) === value;
  const brand = at(4, 'ftyp') && b.length >= 12 && b.readUInt32BE(0) >= 12 ? b.toString('latin1', 8, 12) : '';
  switch (type) {
    case 'image/png': return b.subarray(0, 8).equals(PNG);
    case 'image/jpeg': return b.subarray(0, 3).equals(JPEG);
    case 'image/gif': return at(0, 'GIF87a') || at(0, 'GIF89a');
    case 'image/webp': return at(0, 'RIFF') && at(8, 'WEBP') && at(12, 'VP8');
    case 'image/avif': return /^(avif|avis)$/.test(brand);
    case 'image/heif':
    case 'image/heic': return /^(heic|heix|hevc|hevx|mif1|msf1)$/.test(brand);
    case 'image/bmp': return at(0, 'BM') && b.length >= 18 && b.readUInt32LE(10) >= 14;
    case 'image/x-icon': return at(0, '\0\0\x01\0') && b.length >= 6 && b.readUInt16LE(4) > 0;
    case 'video/quicktime': return brand === 'qt  ';
    case 'video/3gpp': return brand.startsWith('3g');
    case 'video/mp4':
    case 'audio/mp4': return /^(iso[m2-9]|mp4[12]|M4[AV] |avc1|dash|MSNV)$/.test(brand);
    case 'video/webm':
    case 'audio/webm': return b.subarray(0, 4).equals(EBML) && b.includes('webm');
    case 'video/x-matroska': return b.subarray(0, 4).equals(EBML) && b.includes('matroska');
    case 'video/x-msvideo': return at(0, 'RIFF') && at(8, 'AVI ');
    case 'video/mpeg': return at(0, '\0\0\x01\xba') || at(0, '\0\0\x01\xb3');
    case 'video/mp2t': return b[0] === 0x47 && b[188] === 0x47 && b[376] === 0x47;
    case 'video/x-flv': return at(0, 'FLV\x01');
    case 'video/ogg':
    case 'audio/ogg': return at(0, 'OggS\0');
    case 'audio/flac': return at(0, 'fLaC');
    case 'audio/wav': return at(0, 'RIFF') && at(8, 'WAVE');
    case 'audio/mpeg': return (at(0, 'ID3') && b[3] >= 2 && b[3] <= 4) ||
      (b.length >= 4 && b[0] === 0xff && (b[1] & 0xe6) === 0xe2 && (b[2] & 0xf0) !== 0xf0);
    case 'audio/aac': return b.length >= 7 && b[0] === 0xff && (b[1] & 0xf6) === 0xf0;
    case 'text/plain': {
      if (b.length < Math.min(size, PREFIX_BYTES)) return false;
      try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(b, { stream: size > b.length });
        return !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text) && !/^\s*(?:<|%PDF-)/i.test(text);
      } catch { return false; }
    }
    default: return false;
  }
}

interface PreviewOptions { mimetype: string; filename: string; inline?: boolean; fileSize: number }

/** Install safe defaults before streaming. Only the start of the original file can opt into a preview.
 * PDF viewers require an unsandboxed document, so PDFs and other active formats always download. */
export function fileHeaders(res: Response, options: PreviewOptions, prefix?: Buffer): void {
  const inline = options.inline && prefix && matches(options.mimetype, prefix, options.fileSize);
  // An SVG can hold scripts. As a picture on a page (<img>) they never run, and as an address it only saves.
  res.setHeader('Content-Type', inline || options.mimetype === 'image/svg+xml' ? options.mimetype : 'application/octet-stream');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${options.filename}"`);
  protectBytes(res);
}

export function thumbnailBytes(value: unknown): { type: string; bytes: Buffer } | null {
  if (typeof value !== 'string' || value.length > 256 * 1024) return null;
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!m) return null;
  const bytes = Buffer.from(m[2], 'base64');
  return matches(m[1], bytes, bytes.length) ? { type: m[1], bytes } : null;
}

export function protectBytes(res: Response): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src data:; media-src 'self'; style-src 'unsafe-inline'");
}
