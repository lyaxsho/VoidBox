import { Router, Request, Response, NextFunction } from 'express';
import fs from 'node:fs';
import os from 'node:os';
import type { Server } from 'node:http';
import { User, UserFile, Notification } from './models.js';
import { extractAuth } from './jwtAuth.js';
import { removeAccount, removeDrop } from './accountRemoval.js';
import { sweepTrash } from './trash.js';
import { broadcastSseMessage } from './sse.js';
import { pushQueueStats } from './telegramPush.js';
import { TEMP_DIR } from './diskSpace.js';
import { LOCAL_DEV } from './mode.js';
import { checkAdminSecret } from './adminSecret.js';
import { provenNow } from './emailProof.js';

const router = Router();

/** Search text is matched literally: an unescaped `(` or `.*` from the search box must not become a regex. */
const literal = (q: string) => q.slice(0, 200).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** ?sort=field or ?sort=-field, limited to the allowed fields. */
function sortParam(raw: unknown, allowed: string[], fallback: Record<string, 1 | -1>): Record<string, 1 | -1> {
  if (typeof raw !== 'string') return fallback;
  const desc = raw.startsWith('-');
  const field = desc ? raw.slice(1) : raw;
  return allowed.includes(field) ? { [field]: desc ? -1 : 1, _id: 1 } : fallback;
}

/** All an admin gets to see of an account or a drop. A new database field stays private until it is named here. */
const USER_FIELDS = ['_id', 'email', 'first_name', 'last_name', 'username', 'email_verified', 'is_admin', 'telegram_id', 'secure_upload_enabled', 'created_at'] as const;
const FILE_FIELDS = ['_id', 'slug', 'name', 'size', 'mimetype', 'type', 'storage_mode', 'user_id', 'download_count', 'created_at', 'expiry_at', 'trashed_at'] as const;
const only = (fields: readonly string[]) => Object.fromEntries(fields.map((f) => [f, 1 as const]));

const STARTED_AT = new Date(Date.now() - Math.round(process.uptime() * 1000));
const VERSION = (() => {
  if (process.env.GIT_COMMIT) return process.env.GIT_COMMIT.slice(0, 12);
  try {
    return String(JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version || 'unknown');
  } catch { return 'unknown'; }
})();

/** Overridable in tests so a restart does not end the test run. */
export const restartControl = {
  delayMs: 500,
  cooldownMs: 60_000,
  exit: (code: number) => { process.exit(code); },
};
let lastRestartAt = 0;

export async function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (await allowed(req, res, req.headers['x-admin-secret'])) return next();
  if (!res.headersSent) res.status(403).json({ error: 'Admin access required' });
}

/** The right secret, or an account that is an admin now. After too many wrong secrets it answers 429 itself. */
async function allowed(req: Request, res: Response, secret: unknown): Promise<boolean> {
  const auth = extractAuth(req);
  // The token's is_admin can be up to 30 days old: a removed admin must lose access now.
  if (auth?.is_admin && await User.exists({ _id: auth.id, is_admin: true }).catch(() => null)) return true;
  const by = await checkAdminSecret(req, secret).catch(() => null);
  if (by === 'ok') return true;
  if (by === null) res.status(503).json({ error: 'Admin verification temporarily unavailable' });
  if (typeof by === 'number') {
    const wait = by;
    res.setHeader('Retry-After', String(wait));
    res.status(429).json({ error: `Too many wrong tries. Try again in ${Math.ceil(wait / 60)} min.`, retry_after_s: wait });
  }
  return false;
}

// POST /api/admin/verify — check secret or JWT admin flag
router.post('/verify', async (req, res) => {
  if (await allowed(req, res, req.body?.secret)) return res.json({ ok: true });
  if (!res.headersSent) res.status(403).json({ error: 'Invalid admin credentials' });
});

// GET /api/admin/stats
router.get('/stats', requireAdmin, async (_req, res) => {
  try {
    const [totalUsers, verifiedUsers, telegramUsers, totalFiles, secureFiles, storageResult] =
      await Promise.all([
        User.countDocuments({ deleted_at: null }),
        User.countDocuments({ email_verified: true }),
        User.countDocuments({ telegram_id: { $exists: true } }),
        UserFile.countDocuments(),
        UserFile.countDocuments({ storage_mode: 'secure' }),
        UserFile.aggregate([{ $group: { _id: null, total: { $sum: '$size' } } }]),
      ]);

    res.json({
      users: { total: totalUsers, verified: verifiedUsers, telegram: telegramUsers },
      files: { total: totalFiles, secure: secureFiles, standard: totalFiles - secureFiles },
      storage: storageResult[0]?.total ?? 0,
    });
  } catch (err: any) {
    console.error('[Admin] Error fetching stats:', err);
    res.status(500).json({ error: 'Failed to fetch stats', details: LOCAL_DEV ? err?.message : undefined });
  }
});

// GET /api/admin/users?page=1&limit=20&q=
router.get('/users', requireAdmin, async (req, res) => {
  try {
    const page  = Math.max(1, parseInt(req.query.page  as string) || 1);
    const limit = Math.min(100, parseInt(req.query.limit as string) || 20);
    const q     = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    const filter: Record<string, unknown> = { deleted_at: null };
    if (q) filter.email = { $regex: literal(q), $options: 'i' };

    const [users, total] = await Promise.all([
      User.find(filter, only(USER_FIELDS))
        .sort(sortParam(req.query.sort, ['created_at', 'email'], { created_at: -1, _id: 1 }))
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      User.countDocuments(filter),
    ]);

    const userIds = users.map((u) => u._id);
    const fileCounts = await UserFile.aggregate([
      { $match: { user_id: { $in: userIds } } },
      { $group: { _id: '$user_id', count: { $sum: 1 }, size: { $sum: '$size' } } },
    ]);
    const fileMap = Object.fromEntries(fileCounts.map((f) => [f._id, f]));

    res.json({
      users: users.map((u) => ({
        ...u,
        file_count: fileMap[u._id]?.count ?? 0,
        total_size: fileMap[u._id]?.size  ?? 0,
      })),
      total,
      page,
      pages: Math.ceil(total / limit),
    });
  } catch (err: any) {
    console.error('[Admin] Error fetching users:', err);
    res.status(500).json({ error: 'Failed to fetch users', details: err?.message });
  }
});

// PATCH /api/admin/users/:id  { action: 'verify_email' | 'toggle_admin' | 'unlink_telegram' }
router.patch('/users/:id', requireAdmin, async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user || user.deleted_at) return res.status(404).json({ error: 'User not found' });

    const { action } = req.body;
    if (action === 'toggle_admin' && user.is_admin && extractAuth(req)?.id === req.params.id) {
      return res.status(400).json({ error: 'You cannot remove your own admin access' });
    }
    if (action === 'verify_email') {
      await User.updateOne({ _id: req.params.id }, { $set: provenNow(), $unset: { email_verify_token: 1 } });
    } else if (action === 'toggle_admin') {
      await User.updateOne({ _id: req.params.id }, { $set: { is_admin: !user.is_admin } });
    } else if (action === 'unlink_telegram') {
      await User.updateOne(
        { _id: req.params.id },
        { $set: { secure_upload_enabled: false }, $unset: { telegram_id: 1, telegram_session: 1, channel_id: 1, username: 1, photo_url: 1 } }
      );
    } else {
      return res.status(400).json({ error: 'Unknown action' });
    }

    res.json({ success: true });
  } catch (err: any) {
    console.error('[Admin] Error updating user:', err);
    res.status(500).json({ error: 'Failed to update user', details: err?.message });
  }
});

// DELETE /api/admin/users/:id
router.delete('/users/:id', requireAdmin, async (req, res) => {
  try {
    if (extractAuth(req)?.id === req.params.id) {
      return res.status(400).json({ error: 'You cannot delete your own account here' });
    }
    if (!await removeAccount(req.params.id)) return res.status(404).json({ error: 'User not found' });
    res.json({ success: true });
    void sweepTrash(); // the bytes follow, with retries
  } catch (err: any) {
    console.error('[Admin] Error deleting user:', err);
    res.status(500).json({ error: 'Failed to delete user', details: err?.message });
  }
});

// GET /api/admin/files?page=1&limit=20&q=
router.get('/files', requireAdmin, async (req, res) => {
  try {
    const page  = Math.max(1, parseInt(req.query.page  as string) || 1);
    const limit = Math.min(100, parseInt(req.query.limit as string) || 20);
    const q     = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    const filter: Record<string, unknown> = { trash_purging: { $ne: true } };
    if (q) filter.name = { $regex: literal(q), $options: 'i' };
    const sort = sortParam(req.query.sort, ['created_at', 'name', 'size', 'download_count'], { created_at: -1, _id: 1 });

    const [files, total] = await Promise.all([
      UserFile.find(filter, only(FILE_FIELDS)).sort(sort).skip((page - 1) * limit).limit(limit).lean(),
      UserFile.countDocuments(filter),
    ]);

    const userIds = [...new Set(files.map((f) => f.user_id))];
    const owners  = await User.find({ _id: { $in: userIds } }, { email: 1 }).lean();
    const emailMap = Object.fromEntries(owners.map((u) => [u._id, u.email]));

    res.json({
      files: files.map((f) => ({ ...f, user_email: emailMap[f.user_id] ?? '—' })),
      total,
      page,
      pages: Math.ceil(total / limit),
    });
  } catch (err: any) {
    console.error('[Admin] Error fetching files:', err);
    res.status(500).json({ error: 'Failed to fetch files', details: err?.message });
  }
});

// DELETE /api/admin/files/:id
router.delete('/files/:id', requireAdmin, async (req, res) => {
  try {
    if (!await removeDrop(req.params.id)) return res.status(404).json({ error: 'File not found' });
    res.json({ success: true });
    void sweepTrash(); // the bytes follow, with retries
  } catch (err: any) {
    console.error('[Admin] Error deleting file:', err);
    res.status(500).json({ error: 'Failed to delete file', details: err?.message });
  }
});

// GET /api/admin/notifications
router.get('/notifications', requireAdmin, async (req, res) => {
  try {
    const page  = Math.max(1, parseInt(req.query.page  as string) || 1);
    const limit = Math.min(100, parseInt(req.query.limit as string) || 20);

    const [notifications, total] = await Promise.all([
      Notification.find().sort({ created_at: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Notification.countDocuments(),
    ]);

    res.json({
      notifications,
      total,
      page,
      pages: Math.ceil(total / limit),
    });
  } catch (err: any) {
    console.error('[Admin] Error fetching notifications:', err);
    res.status(500).json({ error: 'Failed to fetch notifications', details: err?.message });
  }
});

// POST /api/admin/notifications
router.post('/notifications', requireAdmin, async (req, res) => {
  try {
    const { title, content } = req.body;
    if (!title || !content) {
      return res.status(400).json({ error: 'Title and content are required' });
    }
    const notification = await Notification.create({ title, content, active: true });
    broadcastSseMessage('refresh', { action: 'push', id: notification._id });
    res.json(notification);
  } catch (err: any) {
    console.error('[Admin] Error creating notification:', err);
    res.status(500).json({ error: 'Failed to create notification', details: err?.message });
  }
});

// PATCH /api/admin/notifications/:id
router.patch('/notifications/:id', requireAdmin, async (req, res) => {
  try {
    const { active, title, content } = req.body;
    const updateFields: Record<string, any> = {};
    if (active !== undefined) {
      if (typeof active !== 'boolean') {
        return res.status(400).json({ error: 'Active must be a boolean' });
      }
      updateFields.active = active;
    }
    if (title !== undefined) {
      if (typeof title !== 'string') {
        return res.status(400).json({ error: 'Title must be a string' });
      }
      if (title.trim() === '') {
        return res.status(400).json({ error: 'Title cannot be empty' });
      }
      updateFields.title = title;
    }
    if (content !== undefined) {
      if (typeof content !== 'string') {
        return res.status(400).json({ error: 'Content must be a string' });
      }
      if (content.trim() === '') {
        return res.status(400).json({ error: 'Content cannot be empty' });
      }
      updateFields.content = content;
    }

    if (Object.keys(updateFields).length === 0) {
      return res.status(400).json({ error: 'No updatable fields provided' });
    }

    const notification = await Notification.findByIdAndUpdate(
      req.params.id,
      { $set: updateFields },
      { new: true }
    );
    if (!notification) return res.status(404).json({ error: 'Notification not found' });
    broadcastSseMessage('refresh', { action: 'update', id: notification._id, updatedFields: updateFields });
    res.json(notification);
  } catch (err: any) {
    console.error('[Admin] Error updating notification:', err);
    res.status(500).json({ error: 'Failed to update notification', details: err?.message });
  }
});

// DELETE /api/admin/notifications/:id
router.delete('/notifications/:id', requireAdmin, async (req, res) => {
  try {
    const result = await Notification.deleteOne({ _id: req.params.id });
    if (result.deletedCount === 0) return res.status(404).json({ error: 'Notification not found' });
    broadcastSseMessage('refresh', { action: 'unsend', id: req.params.id });
    res.json({ success: true });
  } catch (err: any) {
    console.error('[Admin] Error deleting notification:', err);
    res.status(500).json({ error: 'Failed to delete notification', details: err?.message });
  }
});

// GET /api/admin/health — read-only process facts for the Server card (and restart polling).
router.get('/health', requireAdmin, async (_req, res) => {
  const mem = process.memoryUsage();
  const cooldownLeft = Math.max(0, lastRestartAt + restartControl.cooldownMs - Date.now());
  const pushes = pushQueueStats();
  const disk = await fs.promises.statfs(TEMP_DIR).catch(() => null);
  res.set('Cache-Control', 'no-store').json({
    uptime_s: Math.round(process.uptime()),
    started_at: STARTED_AT.toISOString(),
    node: process.version,
    version: VERSION,
    memory: { rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal },
    system: { total: os.totalmem(), free: os.freemem(), load1: +os.loadavg()[0].toFixed(2) },
    disk: disk && { total: disk.blocks * disk.bsize, used: (disk.blocks - disk.bfree) * disk.bsize, free: disk.bavail * disk.bsize },
    uploads: { running: pushes.active, waiting: pushes.waiting, concurrency: pushes.max },
    restart_cooldown_s: Math.ceil(cooldownLeft / 1000),
  });
});

// POST /api/admin/restart — answer 202 first, then exit; Docker (restart: unless-stopped) starts a fresh process.
router.post('/restart', requireAdmin, (req, res) => {
  const now = Date.now();
  const wait = lastRestartAt + restartControl.cooldownMs - now;
  if (wait > 0) {
    const retry = Math.ceil(wait / 1000);
    res.set('Retry-After', String(retry));
    return res.status(429).json({ error: `The API was restarted moments ago. Try again in ${retry} s.`, retry_after_s: retry });
  }
  lastRestartAt = now;
  const at = new Date(now).toISOString();
  console.log(`[admin] restart requested by ${extractAuth(req)?.id ?? 'admin-secret'} at ${at}`);
  // The socket knows the http.Server that accepted it: close it so no new connections land on a dying process.
  const server = (req.socket as unknown as { server?: Server }).server;
  res.on('finish', () => {
    setTimeout(() => {
      try { server?.close(); server?.closeIdleConnections?.(); } catch { /* already closing */ }
      console.log('[admin] exiting for restart');
      restartControl.exit(0);
    }, restartControl.delayMs);
  });
  res.status(202).json({ restarting: true, at });
});

export default router;
