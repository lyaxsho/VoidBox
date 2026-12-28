// Per-drop access: the owner picks "restricted" (only them and the people they add by email; every
// share link is off), "links" (also anyone with a share link the owner made; the normal address stays
// private) or "link" (anyone with the normal address). Independent of where the bytes are stored.
import { User, UserFile, type IUser } from './models.js';
import { provenEmail } from './emailProof.js';
import { shownText } from './shownText.js';
import type { JwtPayload } from './jwtAuth.js';

export type Access = 'restricted' | 'links' | 'link';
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

type Shared = { shared_with?: string[] | null; shared_until?: { email: string; until: Date }[] | null };
export const accessEnds = (file: Shared, email: string): Date | null => file.shared_until?.find((x) => x.email === email)?.until ?? null;
/** The people who can open it now (without those whose access has ended). */
export function sharedPeople(file: Shared, now = Date.now()): string[] {
  return (file.shared_with ?? []).filter((email) => { const end = accessEnds(file, email); return !end || new Date(end).getTime() > now; });
}

/** In Trash, a drop is only its owner's: shared people and links wait until it is restored. */
export const inTrash = async (slug: string) => !!(await UserFile.exists({ slug, trashed_at: { $ne: null } }));

type LibraryRow = { user_id: string; trashed_at?: Date | null; trash_purging?: boolean };
/** Whose libraries hold a drop, and what decides who may open it. */
export const libraryRows = (slug: string): Promise<LibraryRow[]> => UserFile.find({ slug }, { user_id: 1, trashed_at: 1, trash_purging: 1 }).lean() as any;

/** 'owner', 'viewer', or null when this request may not open the drop. `known`: its rows, read just now for this request. */
export async function roleFor(
  file: { slug: string; access?: Access | null; storage_mode?: string } & Shared,
  auth: JwtPayload | null,
  known?: LibraryRow[],
): Promise<Role | null> {
  const rows = known ?? await libraryRows(file.slug);
  // Deleted forever, or by an admin: closed for everybody while the bytes go.
  if (rows.some((r) => r.trash_purging)) return null;
  if (auth && rows.some((r) => String(r.user_id) === String(auth.id))) return 'owner';
  if (rows.some((r) => r.trashed_at)) return null;
  if (effectiveAccess(file) === 'link') return 'viewer';
  if (auth && file.shared_with?.length) {
    // From the account as it is now, never from the token: the address must be confirmed.
    const email = await provenEmail(auth.id);
    if (email && sharedPeople(file).includes(email)) return 'viewer';
  }
  return null;
}

/** The owner's account: Secure drops are read from their Telegram channel with their session. */
export async function ownerUser(slug: string): Promise<IUser | null> {
  const row = await UserFile.findOne({ slug }, { user_id: 1 }).sort({ created_at: 1 }).lean();
  return row ? await User.findById(row.user_id).lean() as IUser | null : null;
}

/**
 * What somebody who opens a shared drop is told about who shared it. Null when they never gave a name: accounts without one are called by the
 * first part of their address, and no part of an address is shown to somebody who only has the link.
 */
export async function ownerName(userId: string): Promise<string | null> {
  const u = await User.findById(userId, { first_name: 1, last_name: 1, email: 1 }).lean();
  const first = shownText(u?.first_name), last = shownText(u?.last_name);
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  if (!first || /[@]/.test(first + last) || (!last && u?.email && same(first, u.email.split('@')[0]))) return null;
  return `${first} ${last}`.trim().replace(/\s+/g, ' ').slice(0, 60);
}

/** The same, for a drop's own address. */
export async function sharedBy(slug: string): Promise<string | null> {
  const own = await UserFile.findOne({ slug }, { user_id: 1 }).lean();
  return own ? ownerName(own.user_id) : null;
}
