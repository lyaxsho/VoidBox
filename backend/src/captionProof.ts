/**
 * Proof in a message's caption that this server stored that drop in that channel. Rebuild reads captions
 * back, and a caption is text the channel's owner can write: only with the proof does a restored drop get
 * its old address back. A changed JWT_SECRET only means new addresses.
 */
import crypto from 'node:crypto';
import { JWT_SECRET } from './jwtAuth.js';

export const proofFor = (channelId: number, slug: string) =>
  crypto.createHmac('sha256', JWT_SECRET).update(`vb.caption\0${channelId}\0${slug}`).digest('base64url').slice(0, 22);

export function provenHere(channelId: number, slug: string, proof: string | undefined): boolean {
  const want = Buffer.from(proofFor(channelId, slug)), got = Buffer.from(proof ?? '');
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
