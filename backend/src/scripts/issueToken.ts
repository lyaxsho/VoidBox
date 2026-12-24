/**
 * Make a personal access token for an account, from the server shell (bootstrap for the CLI before
 * the settings page exists). Prints the token once.
 *
 *   node dist/scripts/issueToken.js --email you@example.com --name "my laptop" --scopes files:read,files:write --days 90
 *   node dist/scripts/issueToken.js --revoke tok_...
 */
import '../env.js';
import mongoose from 'mongoose';
import { User } from '../models.js';
import { issueToken, ApiToken } from '../apiTokens.js';

const args = new Map<string, string>();
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) args.set(argv[i].slice(2), argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true');

await mongoose.connect(process.env.MONGODB_URL!);
try {
  if (args.has('revoke')) {
    const r = await ApiToken.updateOne({ _id: args.get('revoke'), revoked_at: { $exists: false } }, { revoked_at: new Date() });
    console.log(r.matchedCount ? 'revoked (takes effect within 60 s)' : 'no such active token');
  } else {
    const email = (args.get('email') || '').toLowerCase();
    const user = email ? await User.findOne({ email }) : null;
    if (!user) throw new Error('usage: --email <account email> [--name N] [--scopes files:read,files:write] [--days N]');
    const days = Number(args.get('days') || 0);
    const { token, record } = await issueToken(user._id, args.get('name') || 'cli', args.get('scopes') || 'files:read,files:write', days || undefined);
    console.log(JSON.stringify({ ...record, token }, null, 2));
    console.error('Shown once: store it now. Run `voidbox login` and paste it.');
  }
} finally {
  await mongoose.disconnect();
}
