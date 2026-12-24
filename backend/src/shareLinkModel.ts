/** The share link records (shareLinks.ts), on their own so that clean-up code can use them without the routes. */
import mongoose, { Schema } from 'mongoose';

export interface IShareLink {
  _id: string;
  token: string;
  slug: string;
  user_id: string;
  label: string;
  password_hash?: string;
  expires_at?: Date | null;
  revoked_at?: Date | null;
  max_downloads?: number | null;
  downloads: number;
  created_at: Date;
  last_used_at?: Date;
}

const shareLinkSchema = new Schema<IShareLink>({
  _id: { type: String, required: true },
  token: { type: String, required: true, unique: true },
  slug: { type: String, required: true, index: true },
  user_id: { type: String, required: true, index: true },
  label: { type: String, default: '', maxlength: 60 },
  password_hash: { type: String },
  expires_at: { type: Date, default: null },
  revoked_at: { type: Date, default: null },
  max_downloads: { type: Number, default: null },
  downloads: { type: Number, default: 0 },
  created_at: { type: Date, default: Date.now },
  last_used_at: { type: Date },
}, { _id: false });

// Ended links stay listed for 30 days, then go (TTL ignores docs where the date is null).
shareLinkSchema.index({ revoked_at: 1 }, { expireAfterSeconds: 30 * 86400 });
shareLinkSchema.index({ expires_at: 1 }, { expireAfterSeconds: 30 * 86400 });

export const ShareLink = mongoose.models.ShareLink as mongoose.Model<IShareLink>
  ?? mongoose.model<IShareLink>('ShareLink', shareLinkSchema);
