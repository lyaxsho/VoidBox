import { usageError } from './output.mjs';

/** A secret: a hidden prompt on a terminal, else the first line of stdin. Never argv (process list, shell history). */
export async function readSecret(label) {
  if (!process.stdin.isTTY) {
    let s = '';
    for await (const c of process.stdin) { s += c; if (s.length > 64 * 1024) throw usageError('stdin is too long'); }
    return s.split(/\r?\n/)[0];
  }
  process.stderr.write(`${label}: `);
  process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding('utf8');
  return await new Promise((resolve, reject) => {
    let pw = '';
    const done = (fn) => { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off('data', on); process.stderr.write('\n'); fn(); };
    const on = (ch) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') return done(() => resolve(pw));
        if (c === '\u0003') return done(() => reject(usageError('cancelled')));
        if (c === '\u007f' || c === '\b') pw = pw.slice(0, -1); else pw += c;
      }
    };
    process.stdin.on('data', on);
  });
}
