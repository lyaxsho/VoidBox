/** How hard a passphrase is to guess, roughly. Runs here only; nothing is sent. No word list: it looks at
 *  length, variety and the usual shortcuts (repeats, runs like 1234 or qwerty, common words). */
export interface Strength { level: 0 | 1 | 2 | 3; label: string; tip: string }
const LABELS = ['Too easy to guess', 'Weak', 'Good', 'Strong'];
const RUNS = ['abcdefghijklmnopqrstuvwxyz', '01234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const COMMON = /pass(word|phrase|code)?|voidbox|letmein|welcome|admin|iloveyou|monkey|dragon|football|secret|login|master/gi;

export function passStrength(pass: string): Strength {
  const s = pass.normalize('NFKD').toLowerCase().replace(COMMON, '*');
  // Characters that follow from the ones before (aaa, 1234, qwer, abcabc) hardly count.
  let bits = 0;
  const alphabet = (/[a-z]/i.test(pass) ? 26 : 0) + (/[A-Z]/.test(pass) && /[a-z]/.test(pass) ? 10 : 0) + (/\d/.test(pass) ? 10 : 0) + (/[^a-z0-9]/i.test(pass) ? 14 : 0);
  // Words are easier to guess than random letters, so letters inside a long word count for less.
  const perChar = Math.log2(Math.max(alphabet, 2)) * (/^[\p{L}\s'-]+$/u.test(pass) ? 0.5 : 0.7);
  for (let i = 0; i < s.length; i++) {
    const two = s.slice(i - 1, i + 1), back = [...two].reverse().join('');
    const easy = i > 0 && (s[i] === s[i - 1] || RUNS.some((r) => r.includes(two) || r.includes(back)));
    const repeat = i > 2 && s.slice(0, i).includes(s.slice(i - 2, i + 1));
    bits += easy || repeat ? 0.5 : perChar;
  }
  const level = pass.length < 10 || bits < 24 ? 0 : bits < 38 ? 1 : bits < 56 ? 2 : 3;
  return { level, label: LABELS[level], tip: level < 2 ? 'Add a few unrelated words, like four picked at random.' : level === 2 ? 'One more word makes it stronger.' : '' };
}
