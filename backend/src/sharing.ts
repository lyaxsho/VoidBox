// Per-drop access, like Google Drive: the owner picks "restricted" (only them and the people they
// add by email) or "link" (anyone with the link). Independent of where the bytes are stored.
import { User, UserFile, type IUser } from './models.js';
import type { JwtPayload } from './jwtAuth.js';

export type Access = 'restricted' | 'link';
export type Role = 'owner' | 'viewer';

/** Drops from before sharing keep how they worked: Standard links were public, Secure owner-only. */
export function effectiveAccess(file: { access?: Access | null; storage_mode?: string }): Access {
  return file.access ?? (file.storage_mode === 'standard' ? 'link' : 'restricted');
}

export const MAX_SHARED_PEOPLE = 50;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Clean an emails list from a request: trimmed, lowercase, valid, unique. null when it is invalid. */
export function cleanEmails(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_SHARED_PEOPLE) return null;
  const out = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string') return null;
    const email = item.trim().toLowerCase();
    if (!EMAIL.test(email) || email.length > 254) return null;
    out.add(email);
  }
  return [...out];
}

async function emailOf(auth: JwtPayload): Promise<string | undefined> {
  // Download-scope tokens (in <video>/<img> URLs) carry only the user id.
  if (auth.email) return auth.email.toLowerCase();
  const user = await User.findById(auth.id, { email: 1 }).lean();
  return user?.email?.toLowerCase();
}

/** 'owner', 'viewer', or null when this request may not open the drop. */
export async function roleFor(
  file: { slug: string; access?: Access | null; storage_mode?: string; shared_with?: string[] | null },
  auth: JwtPayload | null,
): Promise<Role | null> {
  if (auth && await UserFile.exists({ slug: file.slug, user_id: auth.id })) return 'owner';
  if (effectiveAccess(file) === 'link') return 'viewer';
  if (auth && file.shared_with?.length) {
    const email = await emailOf(auth);
    if (email && file.shared_with.includes(email)) return 'viewer';
  }
  return null;
}

/** The owner's account: Secure drops are read from their Telegram channel with their session. */
export async function ownerUser(slug: string): Promise<IUser | null> {
  const row = await UserFile.findOne({ slug }, { user_id: 1 }).sort({ created_at: 1 }).lean();
  return row ? await User.findById(row.user_id).lean() as IUser | null : null;
}
