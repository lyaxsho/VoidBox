/**
 * Whether an account has shown that it reads its email address. Drops shared by email open only then.
 *
 * `email_verified` alone is not enough: with verification switched off, old sign-ups were marked
 * verified without a code. Those rows still hold the counter every account is created with
 * (email_code_attempts); entering an emailed code removes it. So an old account counts as proven when
 * that counter is gone or was never there, and otherwise after its next sign-in with a code.
 */
import { User } from './models.js';

const FIELDS = { email: 1, email_verified: 1, email_proven_at: 1, email_code_attempts: 1 };
type Row = { email?: string; email_verified?: boolean; email_proven_at?: Date; email_code_attempts?: number };
const isProven = (u: Row | null) => !!u?.email && u.email_verified === true && (!!u.email_proven_at || u.email_code_attempts === undefined);
/** Lean on purpose: a hydrated document would fill in the counter's default. */
const read = (userId: string) => User.findById(userId, FIELDS).lean() as Promise<Row | null>;

/** The account's email in lower case once it is proven, else null (also for a deleted account). */
export async function provenEmail(userId: string): Promise<string | null> {
  const u = await read(userId);
  return isProven(u) ? u!.email!.toLowerCase() : null;
}

/** Set with everything that proves the address. */
export const provenNow = () => ({ email_verified: true, email_proven_at: new Date() });

/** Sending a new code sets the counter again: note first that an old account had already proven its address. */
export async function keepProof(userId: string): Promise<void> {
  const u = await read(userId);
  if (isProven(u) && !u!.email_proven_at) await User.updateOne({ _id: userId }, { $set: { email_proven_at: new Date() } });
}
