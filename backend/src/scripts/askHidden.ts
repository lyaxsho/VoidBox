import readline from 'node:readline';
import { Writable } from 'node:stream';

/** Asks in the terminal without showing what is typed. */
export function askHidden(question: string): Promise<string> {
  if (!process.stdin.isTTY) return Promise.reject(new Error('Run this in a terminal: it has to ask for something.'));
  process.stderr.write(question);
  const rl = readline.createInterface({ input: process.stdin, output: new Writable({ write(_c, _e, done) { done(); } }), terminal: true });
  return new Promise((resolve, reject) => {
    rl.on('SIGINT', () => { rl.close(); process.stderr.write('\n'); reject(new Error('Stopped.')); });
    rl.question('', (answer) => { rl.close(); process.stderr.write('\n'); resolve(answer); });
  });
}
