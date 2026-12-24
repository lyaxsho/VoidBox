/** Small secrets kept on disk: only this account can read them, and nothing planted at the path is followed or trusted. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const me = () => process.getuid?.();

/** The text, or '' when there is none that this account wrote for itself. */
export function readPrivate(file: string): string {
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    const st = fs.fstatSync(fd);
    if (!st.isFile() || (me() !== undefined && (st.uid !== me() || (st.mode & 0o077) !== 0))) return '';
    return fs.readFileSync(fd, 'utf8').trim();
  } catch { return ''; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

/** Written to a new file next to it and moved over, so a link at the path is replaced and never written through. */
export function writePrivate(file: string, text: string): void {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const next = path.join(dir, `.${path.basename(file)}.${crypto.randomBytes(6).toString('hex')}`);
  try { fs.writeFileSync(next, text, { mode: 0o600, flag: 'wx' }); fs.renameSync(next, file); }
  catch (err) { fs.rmSync(next, { force: true }); throw err; }
}
