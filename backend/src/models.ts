import mongoose, { Schema, Document } from 'mongoose';

export type StorageMode = 'secure' | 'standard';

export type TgUploadStatus = 'pending' | 'uploading' | 'done' | 'failed';

export interface IFile extends Document {
    name: string;
    size: number;
    mimetype: string;
    slug: string;
    uploader_ip: string;
    telegram_file_id: string;
    telegram_message_id: string;
    storage_mode: StorageMode;
    is_chunked: boolean;
    total_chunks?: number;
    /** How chunks were stored: undefined/'bot_api' = Bot API (≤19 MB pieces), 'mtproto' = MTProto parts (≤2000 MiB). */
    part_transport?: 'bot_api' | 'mtproto';
    download_count: number;
    expiry_at?: Date;
    link_accessed_at?: Date;
    created_at: Date;
    /** Background upload status — 'done' for all legacy records */
    tg_upload_status: TgUploadStatus;
    /** Absolute path on ephemeral disk while bg upload is in-flight */
    temp_file_path?: string;
    /** uploadId used to track progress in uploadProgressStore */
    bg_upload_id?: string;
    channel_id?: number;
    /** Who can open it: 'restricted' = owner + shared_with, 'links' = also share links, 'link' = anyone with the address.
     *  Unset on drops made before sharing existed: see effectiveAccess() in sharing.ts. */
    access?: 'restricted' | 'links' | 'link';
    /** Lowercase emails the owner shared the drop with. */
    shared_with?: string[];
    /** People in shared_with whose access ends on a date. No entry = it doesn't end. */
    shared_until?: { email: string; until: Date }[];
    /** SHA-256 (hex) of the whole file, set before it is pushed to Telegram. Unset on older drops. */
    sha256?: string;
    /** The push plan: byte range + SHA-256 of every Telegram part. Kept until the push is done, so a
     *  restart resumes from the parts already confirmed (FileChunk rows) instead of starting over. */
    part_plan?: { offset: number; size: number; sha256: string }[];
    /** Random name the bytes are sent to Telegram under (the real name never goes to the shared bot). */
    tg_filename?: string;
    /** Push attempts so far (retries after network/rate-limit errors, and restarts). */
    push_attempts?: number;
    /** Last push error and its kind (see classifyUploadError in uploadIntegrity.ts). */
    upload_error?: string;
    upload_error_kind?: string;
    /** Waiting for the owner's storage channel since then; its temp file is kept (telegramPush.ts). */
    push_paused_at?: Date;
    /** Set on every File that shares its stored Telegram bytes with another (instant copies, Phase 6).
     *  The bytes are deleted only when the last File with this ref goes. */
    storage_ref?: string;
    /** Imported from another chat: <user>:<chat>:<message>, so the picker can say it is already here. */
    tg_source?: string;
    /** Notes only (notes.ts): when it was last edited, how many times, and the owner's row still to be written after a save. */
    edited_at?: Date;
    note_rev?: number;
    saving?: { size: number; name?: string; enc?: EncRecord; sha256?: string };
}

const fileSchema = new Schema<IFile>({
    name: { type: String, required: true },
    size: { type: Number, required: true },
    mimetype: { type: String, required: true },
    slug: { type: String, required: true, unique: true },
    uploader_ip: { type: String, required: true },
    telegram_file_id: { type: String, default: '' },
    telegram_message_id: { type: String, default: '' },
    storage_mode: { type: String, enum: ['secure', 'standard'], default: 'standard' },
    is_chunked: { type: Boolean, default: false },
    total_chunks: { type: Number },
    part_transport: { type: String, enum: ['bot_api', 'mtproto'] },
    download_count: { type: Number, default: 0 },
    expiry_at: { type: Date },
    link_accessed_at: { type: Date },
    created_at: { type: Date, default: Date.now },
    tg_upload_status: { type: String, enum: ['pending', 'uploading', 'done', 'failed'], default: 'done' },
    temp_file_path: { type: String },
    bg_upload_id: { type: String },
    channel_id: { type: Number },
    access: { type: String, enum: ['restricted', 'links', 'link'] },
    shared_with: { type: [String], default: undefined, index: true },
    shared_until: { type: [{ _id: false, email: String, until: Date }], default: undefined },
    sha256: { type: String },
    part_plan: { type: [{ _id: false, offset: Number, size: Number, sha256: String }], default: undefined },
    tg_filename: { type: String },
    push_attempts: { type: Number },
    upload_error: { type: String },
    upload_error_kind: { type: String },
    push_paused_at: { type: Date, index: true, sparse: true },
    storage_ref: { type: String, index: true, sparse: true },
    tg_source: { type: String, index: true, sparse: true },
    edited_at: { type: Date },
    note_rev: { type: Number },
    saving: { type: Schema.Types.Mixed },
});
// Channel sync: which messages already belong to a drop (telegramSync.ts).
fileSchema.index({ telegram_message_id: 1, channel_id: 1 });

export const File = mongoose.model<IFile>('File', fileSchema);

/** True when another File still points at the same stored bytes, so they must stay. */
export async function bytesSharedElsewhere(file: { slug: string; storage_ref?: string | null }): Promise<boolean> {
    if (!file.storage_ref) return false;
    return (await File.countDocuments({ storage_ref: file.storage_ref, slug: { $ne: file.slug } })) > 0;
}

export interface IUser {
    _id: string;
    email?: string;
    password_hash?: string;
    email_verified: boolean;
    /** Raised by a new password; logins made with a lower one are over (sessions.ts). Unset counts as 0. */
    token_version?: number;
    /** Deleted by an admin; the empty row stays until its drops are gone (accountRemoval.ts). */
    deleted_at?: Date;
    /** When this account last proved it reads its mail (emailed code or reset link). See emailProof.ts. */
    email_proven_at?: Date;
    email_verify_token?: string;
    magic_link_token?: string;
    magic_link_expires_at?: Date;
    /** One-time 6-digit email code (verify address or sign in), stored hashed. */
    email_code_hash?: string;
    email_code_expires_at?: Date;
    email_code_attempts?: number;
    /** Start of the current wrong-guess window (see EMAIL_CODE_WINDOW_MS in auth.ts). */
    email_code_window_at?: Date;
    secure_upload_enabled: boolean;
    is_admin?: boolean;
    telegram_id?: number;
    telegram_session?: string;  // MTProto session string — persisted so re-login preserves secure upload
    /** sha256 of the token in the emailed link. password_reset_token is the plain one of earlier versions. */
    password_reset_hash?: string;
    password_reset_token?: string;
    password_reset_expires_at?: Date;
    first_name: string;
    last_name?: string;
    username?: string;
    photo_url?: string;
    channel_id?: number;
    channel_ids?: number[];
    /** Channel sync (telegramSync.ts): last full read, and last time the app was open. */
    tg_synced_at?: Date;
    tg_opened_at?: Date;
    /** Secure pushes wait because the storage channel can't be used (channelRecovery.ts). */
    secure_push_pause?: { kind: string; at: Date; retry_at?: Date };
    /** Folder names the user created (folders can be empty). */
    folders?: string[];
    created_at: Date;
}

const userSchema = new Schema<IUser>({
    _id: { type: String, required: true },
    email: { type: String, unique: true, sparse: true, lowercase: true, trim: true },
    password_hash: { type: String },
    token_version: { type: Number },
    email_verified: { type: Boolean, default: false },
    deleted_at: { type: Date, index: true, sparse: true },
    email_proven_at: { type: Date },
    email_verify_token: { type: String },
    magic_link_token: { type: String, index: true, sparse: true },
    magic_link_expires_at: { type: Date },
    email_code_hash: { type: String },
    email_code_expires_at: { type: Date },
    email_code_attempts: { type: Number, default: 0 },
    email_code_window_at: { type: Date },
    secure_upload_enabled: { type: Boolean, default: false },
    is_admin: { type: Boolean, default: false },
    telegram_id: { type: Number, unique: true, sparse: true },
    telegram_session: { type: String },
    password_reset_hash: { type: String, index: true, sparse: true },
    password_reset_token: { type: String, index: true, sparse: true },
    password_reset_expires_at: { type: Date },
    first_name: { type: String, required: true },
    last_name: { type: String },
    username: { type: String },
    photo_url: { type: String },
    channel_id: { type: Number },
    channel_ids: { type: [Number], default: [] },
    secure_push_pause: { type: { _id: false, kind: String, at: Date, retry_at: Date }, default: undefined },
    tg_synced_at: { type: Date },
    tg_opened_at: { type: Date },
    folders: { type: [String], default: [] },
    created_at: { type: Date, default: Date.now },
}, { _id: false });

export const User = mongoose.model<IUser>('User', userSchema);

export interface IAbuseFlag extends Document {
    file_id: mongoose.Types.ObjectId;
    reason: string;
    ip: string;
    flagged_at: Date;
}

const abuseFlagSchema = new Schema<IAbuseFlag>({
    file_id: { type: Schema.Types.ObjectId, ref: 'File' },
    reason: { type: String, required: true },
    ip: { type: String, required: true },
    flagged_at: { type: Date, default: Date.now },
});

export const AbuseFlag = mongoose.model<IAbuseFlag>('AbuseFlag', abuseFlagSchema);

/** A key locked with a passphrase (Argon2id: m KiB, t passes); vault.ts. */
export interface KeySlot { v: 1; salt: string; m: number; t: number; box: string }
/** An encrypted drop's public header and its sealed name, type, size and notes (base64). */
export interface EncRecord { head: string; box: string }

export interface IUserFile extends Document {
    user_id: string;
    name: string;
    slug: string;
    mimetype: string;
    size: number;
    storage_mode: StorageMode;
    created_at: Date;
    notes?: string;
    type: string;
    thumbnail?: string;
    expiry_at?: Date;
    trashed_at?: Date;
    trash_operation?: string;
    trash_purging?: boolean;
    /** When it leaves Trash for good (trash.ts). */
    trash_purge_at?: Date;
    /** Legacy flat folder name (before nested folders); see folder_id. */
    folder?: string;
    /** Folder (folders.ts) the drop is in; unset/null = top level. */
    folder_id?: string | null;
    /** When it was last moved to another folder; unset = never since it was added. A folder's "last change" reads it. */
    folder_at?: Date;
    starred?: boolean;
    tags?: string[];
    /** Copy of File.sha256 for per-user duplicate lookups. */
    sha256?: string;
    /** Video metadata from one ffprobe (mediaLibrary.ts): w,h,dur,vc,ac,ch,hdr,fps,br; {err:true} if unreadable. */
    media?: Record<string, unknown>;
    /** Its message was deleted in Telegram (telegramSync.ts): the bytes are gone. */
    tg_missing?: Date | null;
    /** Encrypted folders (vault.ts): sealed details, sealed thumbnail, and the optional file passphrase. */
    enc?: EncRecord;
    enc_thumb?: string;
    enc_slot?: KeySlot;
    /** Copies of File.edited_at and File.note_rev for lists. */
    edited_at?: Date;
    note_rev?: number;
}

const userFileSchema = new Schema<IUserFile>({
    user_id: { type: String, ref: 'User', required: true },
    name: { type: String, required: true },
    slug: { type: String, required: true, unique: true },
    mimetype: { type: String, required: true },
    size: { type: Number, required: true },
    storage_mode: { type: String, enum: ['secure', 'standard'], default: 'standard' },
    created_at: { type: Date, default: Date.now },
    notes: { type: String },
    type: { type: String, default: 'file' },
    thumbnail: { type: String },
    expiry_at: { type: Date },
    trashed_at: { type: Date },
    trash_operation: { type: String },
    trash_purging: { type: Boolean, index: true, sparse: true },
    trash_purge_at: { type: Date, index: true, sparse: true },
    folder: { type: String, default: '' },
    folder_id: { type: String, default: null, index: true },
    folder_at: { type: Date },
    starred: { type: Boolean, default: false },
    tags: { type: [String], default: [] },
    sha256: { type: String },
    media: { type: Schema.Types.Mixed },
    tg_missing: { type: Date },
    enc: { type: { _id: false, head: String, box: String }, default: undefined },
    enc_thumb: { type: String },
    enc_slot: { type: Schema.Types.Mixed },
    edited_at: { type: Date },
    note_rev: { type: Number },
});

userFileSchema.index({ user_id: 1, created_at: -1 });
userFileSchema.index({ user_id: 1, sha256: 1, size: 1 }, { partialFilterExpression: { sha256: { $exists: true } } });
export const UserFile = mongoose.model<IUserFile>('UserFile', userFileSchema);

export interface IFileChunk extends Document {
    file_slug: string;
    chunk_index: number;
    telegram_file_id: string;
    telegram_message_id: string;
    size: number;
    /** SHA-256 of this part's bytes (unset on older drops). */
    sha256?: string;
}

const fileChunkSchema = new Schema<IFileChunk>({
    file_slug: { type: String, required: true, index: true },
    chunk_index: { type: Number, required: true },
    telegram_file_id: { type: String, default: '' },
    telegram_message_id: { type: String, required: true },
    size: { type: Number, required: true },
    sha256: { type: String },
});
fileChunkSchema.index({ file_slug: 1, chunk_index: 1 }, { unique: true });
fileChunkSchema.index({ telegram_message_id: 1 });

export const FileChunk = mongoose.model<IFileChunk>('FileChunk', fileChunkSchema);

export interface INotification extends Document {
    title: string;
    content: string;
    created_at: Date;
    active: boolean;
}

const notificationSchema = new Schema<INotification>({
    title: { type: String, required: true },
    content: { type: String, required: true },
    created_at: { type: Date, default: Date.now },
    active: { type: Boolean, default: true, index: true },
});

export const Notification = mongoose.model<INotification>('Notification', notificationSchema);

/** Aggregation over UserFile rows: keeps the ones that haven't expired. The File record (joined as
 *  `fileMeta`) has the current expiry; the row's own copy counts only when that record is gone. */
export const liveDropStages = (now = new Date()): mongoose.PipelineStage.FacetPipelineStage[] => [
  { $lookup: { from: File.collection.name, localField: 'slug', foreignField: 'slug', as: 'fileMeta' } },
  { $set: { expiry_at: { $cond: [
    { $gt: [{ $size: '$fileMeta' }, 0] },
    { $ifNull: [{ $arrayElemAt: ['$fileMeta.expiry_at', 0] }, null] },
    '$expiry_at',
  ] } } },
  { $match: { $or: [{ expiry_at: null }, { expiry_at: { $gt: now } }] } },
];
