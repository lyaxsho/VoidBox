export interface FileItem {
  id: string;
  name: string;
  type: 'file' | 'note';
  fileType?: string;
  content?: string;
  notes?: string;
  uploadedAt: Date;
  created_at?: string;
  size?: number;
  slug?: string; // backend slug
  storage_mode?: 'standard' | 'secure';
  mimetype?: string;
  thumbnail?: string;
  expiry_at?: string | null;
  /** Background upload status — undefined means 'done' (legacy records) */
  tg_upload_status?: 'pending' | 'uploading' | 'done' | 'failed';
  bg_upload_id?: string;
  /** Organisation: folder id (lib/folders.ts); null / missing = top level ("My Drops"). */
  folder_id?: string | null;
  /** @deprecated Old flat folder name. The server now files drops by folder_id; App fills this with
   *  the folder's path ("muj/Sem 5") only for screens that still read a string (FilePreviewPage). */
  folder?: string;
  starred?: boolean;
  tags?: string[];
  /** Whole-file SHA-256 (set once stored); same hash + size = duplicate (Phase 6). */
  sha256?: string;
  /** Sharing (Drive-style): who can open it, and how many people it is shared with. */
  access?: 'restricted' | 'links' | 'link';
  shared_count?: number;
  /** Video metadata (backend mediaLibrary.ts): w,h,dur,vc,ac,ch,hdr,fps,br; err = unreadable. */
  media?: MediaMeta;
  /** Its message was deleted in Telegram: the file can't be opened any more. */
  tg_missing?: string | null;
  /** Set on drops someone else shared with you (read-only here). */
  shared_with_me?: boolean;
  owner_name?: string | null;
  /** Encrypted drop (lib/vault): name, type and size here are the real ones only while unlocked. */
  encrypted?: boolean;
  enc?: { head: string; box: string };
  has_enc_thumb?: boolean;
  has_passphrase?: boolean;
  /** Size of the encrypted bytes (size is the readable file's). */
  stored_size?: number;
  /** Notes: when it was last edited, how many saves ago it was new, and what My Drops shows of its text (never for encrypted ones). */
  edited_at?: string | null;
  note_rev?: number;
  note?: { title: string; snippet: string; words: number };
}

export interface AppState {
  currentPage: string;
  files: FileItem[];
  selectedFile?: FileItem;
}

export type PageType = 'home' | 'upload' | 'text' | 'library' | 'media' | 'links' | 'trash' | 'developer' | 'preview' | 'policies';
export interface MediaMeta { w?: number; h?: number; dur?: number; vc?: string; ac?: string; ch?: number; hdr?: boolean; fps?: number; br?: number; err?: boolean }
