// Lists a ZIP (or ZIP-based: jar, apk, cbz, epub, docx...) without downloading it: the central
// directory sits at the end of the file, so two Range requests are enough for any size.
export interface ZipEntry { name: string; size: number; compressed: number; dir: boolean; modified?: Date; /** How it is packed, and where. */ method?: number; offset?: number }

/** Reading from a share link takes along the cookie its password gave. */
export const withPass = (url: string): RequestCredentials => (/\/s\/[0-9a-f]{32}\//i.test(url) ? 'include' : 'same-origin');

const EOCD = 0x06054b50, ZIP64_LOCATOR = 0x07064b50, ZIP64_EOCD = 0x06064b50, CENTRAL = 0x02014b50;
const MAX_DIRECTORY = 32 * 1024 * 1024;
/** More would only fill the browser's memory: the preview is for looking around. */
const MAX_ENTRIES = 100_000;
const TOO_MANY = 'This archive lists too many files to show';
/** A server that can't send parts sends the file from the start: read past this much of it, then give up. */
const MAX_READ_PAST = 64 * 1024 * 1024;

async function range(url: string, start: number, end: number, signal?: AbortSignal): Promise<DataView> {
  const res = await fetch(url, { credentials: withPass(url), headers: { Range: `bytes=${start}-${end}` }, signal });
  if (!res.ok) throw new Error(`Could not read the archive (${res.status})`);
  const want = end - start + 1;
  // A server that ignores Range sends the whole file: keep only what was asked for, and stop there.
  let skip = res.status === 206 ? 0 : start;
  if (skip > MAX_READ_PAST) { void res.body?.cancel(); throw new Error('Could not read the archive in parts'); }
  const out = new Uint8Array(want);
  let n = 0;
  const reader = res.body!.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const part = value.subarray(Math.min(skip, value.length)).subarray(0, want - n);
    skip -= Math.min(skip, value.length);
    out.set(part, n);
    n += part.length;
    if (n === want) { void reader.cancel().catch(() => {}); break; }
  }
  return new DataView(out.buffer, 0, n);
}

const u64 = (v: DataView, at: number) => Number(v.getBigUint64(at, true));

function dosDate(date: number, time: number): Date | undefined {
  if (!date) return undefined;
  return new Date(((date >> 9) & 0x7f) + 1980, ((date >> 5) & 0x0f) - 1, date & 0x1f, (time >> 11) & 0x1f, (time >> 5) & 0x3f, (time & 0x1f) * 2);
}

export async function listZip(url: string, size: number, signal?: AbortSignal): Promise<ZipEntry[]> {
  const tailStart = Math.max(0, size - 65_557); // EOCD (22 B) + longest comment (65535 B)
  const tail = await range(url, tailStart, size - 1, signal);
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === EOCD) { eocd = i; break; }
  if (eocd < 0) throw new Error('Not a ZIP archive');

  let count = tail.getUint16(eocd + 10, true);
  let dirSize = tail.getUint32(eocd + 12, true);
  let dirOffset = tail.getUint32(eocd + 16, true);
  if (dirOffset === 0xffffffff || dirSize === 0xffffffff || count === 0xffff) {
    const loc = eocd - 20;
    if (loc < 0 || tail.getUint32(loc, true) !== ZIP64_LOCATOR) throw new Error('Unsupported ZIP64 archive');
    const z64At = u64(tail, loc + 8);
    const z64 = await range(url, z64At, z64At + 55, signal);
    if (z64.getUint32(0, true) !== ZIP64_EOCD) throw new Error('Damaged ZIP64 archive');
    count = u64(z64, 32);
    dirSize = u64(z64, 40);
    dirOffset = u64(z64, 48);
  }
  if (dirSize > MAX_DIRECTORY || count > MAX_ENTRIES) throw new Error(TOO_MANY);

  const dir = dirOffset >= tailStart && dirOffset + dirSize <= size
    ? new DataView(tail.buffer, tail.byteOffset + (dirOffset - tailStart), dirSize)
    : await range(url, dirOffset, dirOffset + dirSize - 1, signal);
  return readDirectory(dir, count);
}

/** The list of a ZIP that is in memory already. */
export function readZipDirectory(data: ArrayBuffer): ZipEntry[] {
  const v = new DataView(data);
  for (let i = v.byteLength - 22; i >= Math.max(0, v.byteLength - 65_557); i--) {
    if (v.getUint32(i, true) !== EOCD) continue;
    const size = v.getUint32(i + 12, true), at = v.getUint32(i + 16, true);
    if (at + size > v.byteLength) break;
    return readDirectory(new DataView(data, at, size), v.getUint16(i + 10, true));
  }
  throw new Error('Not a ZIP archive');
}

function readDirectory(dir: DataView, count: number): ZipEntry[] {
  const utf8 = new TextDecoder('utf-8');
  const legacy = new TextDecoder('ibm866');
  const out: ZipEntry[] = [];
  for (let p = 0; p + 46 <= dir.byteLength && out.length < count; ) {
    if (dir.getUint32(p, true) !== CENTRAL) break;
    const flags = dir.getUint16(p + 8, true);
    let compressed = dir.getUint32(p + 20, true);
    let sizeOut = dir.getUint32(p + 24, true);
    const nameLen = dir.getUint16(p + 28, true), extraLen = dir.getUint16(p + 30, true), commentLen = dir.getUint16(p + 32, true);
    const nameBytes = new Uint8Array(dir.buffer, dir.byteOffset + p + 46, nameLen);
    const name = (flags & 0x800 ? utf8 : legacy).decode(nameBytes);
    // ZIP64 sizes live in extra field 0x0001 when the 32-bit fields are maxed out.
    for (let e = p + 46 + nameLen; e + 4 <= p + 46 + nameLen + extraLen; ) {
      const id = dir.getUint16(e, true), len = dir.getUint16(e + 2, true);
      if (id === 0x0001) {
        let q = e + 4;
        if (sizeOut === 0xffffffff) { sizeOut = u64(dir, q); q += 8; }
        if (compressed === 0xffffffff) { compressed = u64(dir, q); }
      }
      e += 4 + len;
    }
    if (out.length >= MAX_ENTRIES) throw new Error(TOO_MANY);
    out.push({ name, size: sizeOut, compressed, dir: name.endsWith('/'), method: dir.getUint16(p + 10, true), offset: dir.getUint32(p + 42, true), modified: dosDate(dir.getUint16(p + 14, true), dir.getUint16(p + 12, true)) });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** Extensions that are ZIP files underneath and are worth listing. */
export const ZIP_LIKE = /\.(zip|jar|apk|aar|cbz|epub|xpi|crx|ipa|whl|nupkg|vsix)$/i;
