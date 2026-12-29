/** The share link records (shareLinks.ts), on their own so that clean-up code can use them without the routes. */
import mongoose, { Schema } from 'mongoose';

export interface IShareLink {
  _id: string;
  token: string;
  /** The drop it opens; '' when it opens a folder or several files (setLinks.ts). */
  slug: string;
  folder_id?: string;
  slugs?: string[];
  /** For several files: what people see at the top. */
  title?: string;
  user_id: string;
  label: string;
  password_hash?: string;
  expires_at?: Date | null;
  revoked_at?: Date | null;
  max_downloads?: number | null;
  downloads: number;
  debit_receipts?: { id: string; until: Date }[];
  created_at: Date;
  last_used_at?: Date;
}

const shareLinkSchema = new Schema<IShareLink>({
  _id: { type: String, required: true },
  token: { type: String, required: true, unique: true },
  slug: { type: String, default: '', index: true },
  folder_id: { type: String },
  slugs: { type: [String], default: undefined },
  title: { type: String, maxlength: 60 },
  user_id: { type: String, required: true, index: true },
  label: { type: String, default: '', maxlength: 60 },
  password_hash: { type: String },
  expires_at: { type: Date, default: null },
  revoked_at: { type: Date, default: null },
  max_downloads: { type: Number, default: null },
  downloads: { type: Number, default: 0 },
  debit_receipts: { type: [new Schema({ id: String, until: Date }, { _id: false })], default: undefined },
  created_at: { type: Date, default: Date.now },
  last_used_at: { type: Date },
}, { _id: false });

// Ended links stay listed for 30 days, then go (TTL ignores docs where the date is null).
shareLinkSchema.index({ revoked_at: 1 }, { expireAfterSeconds: 30 * 86400 });
shareLinkSchema.index({ expires_at: 1 }, { expireAfterSeconds: 30 * 86400 });

export type LinkState = 'active' | 'expired' | 'revoked' | 'limit';
export function linkState(l: Pick<IShareLink, 'revoked_at' | 'expires_at' | 'max_downloads' | 'downloads'>, now = Date.now()): LinkState {
  if (l.revoked_at) return 'revoked';
  if (l.expires_at && new Date(l.expires_at).getTime() <= now) return 'expired';
  if (l.max_downloads && l.downloads >= l.max_downloads) return 'limit';
  return 'active';
}

export const ShareLink = mongoose.models.ShareLink as mongoose.Model<IShareLink>
  ?? mongoose.model<IShareLink>('ShareLink', shareLinkSchema);
