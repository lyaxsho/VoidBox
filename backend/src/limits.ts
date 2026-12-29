/**
 * Every limit that protects the server, in one place. The defaults fit the machine this runs on: about
 * 836 MB of memory, 2 cores and a 61 GB disk. Each one can be changed with the variable next to it.
 * Limits per account keep one person from using up what everybody shares; the overall ones keep the
 * server alive when many people are active.
 */
import './env.js';

const MB = 1024 ** 2, GB = 1024 ** 3;
const num = (name: string, fallback: number, min = 1) => {
  const n = parseFloat(process.env[name] ?? '');
  return Number.isFinite(n) && n >= min ? n : fallback;
};

/** Largest single upload. The whole file waits on the server's disk until Telegram has it. */
export const MAX_UPLOAD_BYTES = Math.round(num('MAX_UPLOAD_GB', 8, 0.001) * GB);

/** Disk for bytes on their way to Telegram (diskSpace.ts): claimed before the first byte is written. */
export const DISK = {
  /** Always left free, for the system, the logs and the database. */
  reserve: num('DISK_RESERVE_GB', 3, 0) * GB,
  total: num('UPLOAD_SPACE_GB', 36, 0.001) * GB,
  /** Two of the largest uploads and a few smaller ones. Never less than one largest upload. */
  perUser: Math.max(MAX_UPLOAD_BYTES, num('UPLOAD_SPACE_PER_USER_GB', 20, 0.001) * GB),
  /** Files, whatever their size: an unpacked archive can be ten thousand small ones. */
  filesPerUser: 12_000,
  filesTotal: 40_000,
};

/** Copies of file bytes on this server's disk, so that not every reader waits for Telegram (blockCache.ts). CACHE_GB=0 switches it off. */
export const CACHE = {
  bytes: num('CACHE_GB', 10, 0) * GB,
  /** A copy nobody read for this long goes. */
  keepMs: num('CACHE_HOURS', 24, 0.001) * 60 * 60_000,
  /** Of one new upload, at most this much from its start. */
  perUpload: num('CACHE_PER_UPLOAD_GB', 2, 0) * GB,
  /** Secure drops too. Off: their bytes stay on this server only while they are being sent. */
  secure: process.env.CACHE_SECURE === '1',
};

export const UPLOADS = {
  /** Multipart uploads being received at the same moment. */
  receiving: { running: 24, perUser: 6 },
  /** An upload that sends nothing for this long is given up. */
  idleMs: num('UPLOAD_IDLE_SECONDS', 60) * 1000,
  /** Unfinished resumable uploads. The website sends up to 12 small files at once, next to what was left unfinished. */
  sessions: { total: 400, perUser: 40 },
  /** Pushes to Telegram: sending now, and alive (sending or waiting to retry). */
  pushes: { running: num('PUSH_CONCURRENCY', 3) },
  alive: { running: 60, perUser: 20 },
  /** Small notes sent to Telegram while the request waits. */
  notesWaiting: 100,
  /** A small file, sent over the connection that is already open, is tried again on a new one after this long. */
  smallMs: num('UPLOAD_SMALL_TIMEOUT_S', 30) * 1000,
  /** A push that reports no progress for this long is stopped and tried again. */
  workerSilenceMs: num('UPLOAD_WORKER_SILENCE_MIN', 10) * 60_000,
};

/** Requests in 15 minutes: of one account wherever it is used from, and of everybody signed out behind one internet address. */
export const REQUESTS = { windowMs: 15 * 60_000, perAccount: num('REQUESTS_PER_ACCOUNT', 4500), perAddress: num('REQUESTS_PER_ADDRESS', 300) };

/** Uploads from a link. */
export const REMOTE = {
  running: 4, perUser: 2, waitingPerUser: 20, waiting: 100,
  /** A file whose site doesn't say its size claims this much disk, and twice as much each time it grows past it. */
  firstClaim: num('REMOTE_FIRST_CLAIM_MB', 64, 0.001) * MB,
  /** No room: looked at again this often, and given up after `spaceWaitMs`. */
  spaceRetryMs: num('SPACE_RETRY_SECONDS', 15, 0.01) * 1000, spaceWaitMs: 24 * 60 * 60_000,
  /** Slower than this on average after the first minutes: stopped, so it can't hold a place for hours. */
  minBytesPerSecond: 50 * 1024, graceMs: 2 * 60_000,
  finishedPerUser: 50, keepFinishedMs: 24 * 60 * 60_000,
};

export const EXTRACT = {
  maxBytes: Math.round(num('EXTRACT_MAX_GB', 4, 0.001) * GB),
  maxEntries: 10_000, maxDepth: 32, waitingPerUser: 3, waiting: 20,
  maxMs: 60 * 60_000,
};

/** File bytes being sent to browsers. A Telegram stream holds about 8 MB of memory. */
export const STREAMS = { running: 40, perViewer: 12, waiting: 400, waitMs: 20_000, idleMs: 5 * 60_000,
  /** Notes and ZIP lists, which are held in memory whole (up to 20 MB each). */
  whole: { running: 3, perUser: 2, waitingPerUser: 20, waiting: 60 } };

/** ffprobe and ffmpeg. */
export const MEDIA = {
  probes: { running: 1, perUser: 1, waitingPerUser: 100, waiting: 500 }, probeMs: 25_000,
  tracks: { running: 2, perUser: 1, waitingPerUser: 10, waiting: 40 }, tracksMs: 60_000, tracksCached: 500,
  subtitles: { running: 1, perUser: 1, waitingPerUser: 4, waiting: 20 }, subtitlesMs: 30 * 60_000, subtitleBytes: 20 * MB, subtitleCacheBytes: 200 * MB,
  previews: { running: 1, perUser: 1, waitingPerUser: 4, waiting: 20 }, previewMs: 60 * 60_000, previewSeconds: 4 * 60 * 60, previewBytes: 2 * GB,
  /** No progress for this long: stuck. */
  silenceMs: 2 * 60_000,
  /** Converted streams playing now. */
  live: { running: num('MEDIA_STREAMS_MAX', 3), perViewer: 2 },
  /** Text an ffprobe may print. */
  outputBytes: 2 * MB,
  /** Remembered answers about finished or failed jobs. */
  jobsKept: 500,
};

export const FOLDERS = {
  /** Folders one upload may create, and how deep a path may go. */
  treeItems: 10_000, depth: 32,
  zipPick: 2000, zipEntries: 20_000, zipTicketsPerUser: 5, zipTickets: 100, zips: { running: 6, perUser: 2 },
  /** ZIPs through share links. */
  linkZips: { running: 4, perAddress: 2 },
  /** Files in one link, or included in one request. */
  linkFiles: 2000,
};

/** Instant copies need no upload, so they need a limit: of one file, and of drops in one library. */
export const COPIES = { perFile: 500, dropsPerUser: 200_000 };
/** The newest this many are listed. */
export const TRASH = { listed: 5000 };

/** Notes: the largest that can be edited, how much of one is searched, hits per search, versions kept, and reading old ones for search. */
export const NOTES = { bytes: 10 * MB, searched: 1_000_000, found: 200, versions: 100, reading: { running: 2, perUser: 1, waiting: 5000 }, readAgainMs: 10 * 60_000 };

export const IMPORT = { folders: 5000, drops: 50_000, depth: 32 };

/** The live connection every open tab keeps for announcements. */
export const EVENTS = { total: 500, perAddress: 20 };

export const TELEGRAM = {
  /** Reads of whole channels: over all accounts, and one account's requests in line. */
  reading: { running: 4, perUser: 1, waitingPerUser: 3, waiting: 60 },
  /** Sign-in codes asked for one phone number, and by one account. */
  codesPerNumber: { max: 3, ms: 60 * 60_000 }, codesPerAccount: { max: 6, ms: 24 * 60 * 60_000 },
  qrKeepMs: 5 * 60_000,
  /** What one rebuild reads again to check the hashes in its labels. Drops past this come back without a hash. */
  rebuildCheck: { bytes: 1024 ** 3, ms: 10 * 60_000 },
};

/** Invite mails one address may get in a day, from everybody together. */
export const INVITES = { perOwner: 30, perRecipient: 5 };

/** Kept answers for repeated requests (idempotency.ts). */
export const IDEMPOTENCY = { perUser: 2000, bodyBytes: MB };

/** How long, and with how many bytes to spare, one count covers a reader who goes on with a file (openings.ts). */
export const READINGS = { ms: 6 * 60 * 60_000, spareBytes: 64 * 1024 ** 2 };

/** Tries at a link's password: by one address, and by everybody together (high, so that nobody can lock others out). */
export const LINK_PASSWORDS = { perAddress: { max: 5, ms: 5 * 60_000 }, perAddressHour: { max: 15, ms: 60 * 60_000 }, perLink: { max: 60, ms: 60 * 60_000 }, minLength: 8 };

/** Emailed codes. Every sign-in with a code is one mail. An inbox can take more from everybody together than from one caller, so that nobody can use up somebody else's codes alone. */
export const EMAIL_CODES = {
  perInboxAndCaller: { max: 6, ms: 60 * 60_000 }, perInbox: { max: 20, ms: 60 * 60_000 },
  overall: { max: num('EMAIL_CODES_PER_HOUR', 300), ms: 60 * 60_000 },
};
/** "Confirm it's you" before something sensitive: how long it counts for that login, and wrong passwords per account. */
export const CONFIRM = { ms: 15 * 60_000, passwordTries: { max: 10, ms: 15 * 60_000 } };
