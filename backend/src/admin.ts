import { Router, Request, Response, NextFunction } from 'express';
import { User, UserFile, Notification } from './models.js';
import { extractAuth } from './jwtAuth.js';
import { broadcastSseMessage } from './sse.js';

const router = Router();
const ADMIN_SECRET = process.env.ADMIN_SECRET || '';

export async function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const incomingSecret = req.headers['x-admin-secret'] as string;
  if (ADMIN_SECRET && incomingSecret === ADMIN_SECRET) return next();
  const auth = extractAuth(req);
  // The token's is_admin can be up to 30 days old: a removed admin must lose access now.
  if (auth?.is_admin && await User.exists({ _id: auth.id, is_admin: true }).catch(() => null)) return next();
  return res.status(403).json({ error: 'Admin access required' });
}

// POST /api/admin/verify — check secret or JWT admin flag
router.post('/verify', (req, res) => {
  const incomingSecret = req.body?.secret as string;
  if (ADMIN_SECRET && incomingSecret === ADMIN_SECRET) {
    return res.json({ ok: true });
  }
  const auth = extractAuth(req);
  if (auth?.is_admin) return res.json({ ok: true });
  return res.status(403).json({ error: 'Invalid admin credentials' });
});

// GET /api/admin/stats
router.get('/stats', requireAdmin, async (_req, res) => {
  try {
    const [totalUsers, verifiedUsers, telegramUsers, totalFiles, secureFiles, storageResult] =
      await Promise.all([
        User.countDocuments(),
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
    res.status(500).json({ error: 'Failed to fetch stats', details: process.env.NODE_ENV !== 'production' ? err?.message : undefined });
  }
});

// GET /api/admin/users?page=1&limit=20&q=
router.get('/users', requireAdmin, async (req, res) => {
  try {
    const page  = Math.max(1, parseInt(req.query.page  as string) || 1);
    const limit = Math.min(100, parseInt(req.query.limit as string) || 20);
    const q     = req.query.q as string;

    const filter: Record<string, unknown> = {};
    if (q) filter.email = { $regex: q, $options: 'i' };

    const [users, total] = await Promise.all([
      User.find(filter, { password_hash: 0, telegram_session: 0, email_verify_token: 0 })
        .sort({ created_at: -1 })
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
    if (!user) return res.status(404).json({ error: 'User not found' });

    const { action } = req.body;
    if (action === 'verify_email') {
      await User.updateOne({ _id: req.params.id }, { $set: { email_verified: true }, $unset: { email_verify_token: 1 } });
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
    await Promise.all([
      User.deleteOne({ _id: req.params.id }),
      UserFile.deleteMany({ user_id: req.params.id }),
    ]);
    res.json({ success: true });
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
    const q     = req.query.q as string;

    const filter: Record<string, unknown> = {};
    if (q) filter.name = { $regex: q, $options: 'i' };

    const [files, total] = await Promise.all([
      UserFile.find(filter).sort({ created_at: -1 }).skip((page - 1) * limit).limit(limit).lean(),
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
    await UserFile.deleteOne({ _id: req.params.id });
    res.json({ success: true });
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

export default router;
