import { File, UserFile, User, FileChunk } from './models.js';
import { deleteBotMessage } from './telegramBot.js';
import { acquireClient, releaseClient } from './telegramPool.js';
import { deleteMessage } from './telegram.js';

export async function cleanupExpiredFiles() {
  const expiredFiles = await File.find({
    expiry_at: { $ne: null, $lt: new Date() }
  });

  for (const file of expiredFiles) {
    try {
      console.log(`[cron] cleaning up expired file: slug=${file.slug}, storage_mode=${file.storage_mode}`);

      // 1. Delete standard/secure messages from Telegram
      if (file.storage_mode === 'standard') {
        if (file.is_chunked) {
          const chunks = await FileChunk.find({ file_slug: file.slug });
          for (const chunk of chunks) {
            await deleteBotMessage(chunk.telegram_message_id).catch((e) => {
              console.error(`[cron] failed standard chunk deletion:`, e?.message);
            });
          }
          await FileChunk.deleteMany({ file_slug: file.slug }).catch(() => {});
        } else if (file.telegram_message_id) {
          await deleteBotMessage(file.telegram_message_id).catch((e) => {
            console.error(`[cron] failed standard file deletion:`, e?.message);
          });
        }
      } else if (file.storage_mode === 'secure' && (file.telegram_message_id || file.is_chunked)) {
        // For secure files, locate the uploader's session and channel ID
        const userFile = await UserFile.findOne({ slug: file.slug });
        if (userFile) {
          const user = await User.findById(userFile.user_id);
          const targetChannelId = (file as any).channel_id;
          const candidateChannels: number[] = [];
          if (targetChannelId) {
            candidateChannels.push(targetChannelId);
          } else if (user) {
            if (user.channel_id) candidateChannels.push(user.channel_id);
            if (user.channel_ids && Array.isArray(user.channel_ids)) {
              user.channel_ids.forEach((cid: number) => {
                if (!candidateChannels.includes(cid)) candidateChannels.push(cid);
              });
            }
          }

          if (user && user.telegram_session && candidateChannels.length > 0) {
            // Multi-part Secure files are several messages; delete every part.
            const ids = file.is_chunked
              ? (await FileChunk.find({ file_slug: file.slug })).map((c) => parseInt(c.telegram_message_id, 10))
              : [parseInt(file.telegram_message_id, 10)];
            if (!ids.length || ids.some((id) => !Number.isInteger(id) || id <= 0)) {
              console.warn(`[cron] invalid telegram_message_id for file ${file.slug}, skipping deleteMessage`);
            } else {
              const client = await acquireClient(user.telegram_session);
              try {
                for (const channelId of candidateChannels) {
                  try {
                    for (const id of ids) await deleteMessage(client, channelId, id);
                    if (file.is_chunked) await FileChunk.deleteMany({ file_slug: file.slug }).catch(() => {});
                    break;
                  } catch (e: any) {
                    console.error(`[cron] failed secure file deletion attempt on channel ${channelId}:`, e?.message);
                  }
                }
              } finally {
                releaseClient(user.telegram_session);
              }
            }
          }
        }
      }

      // 2. Delete database records
      await UserFile.deleteMany({ slug: file.slug });
      await File.deleteOne({ _id: file._id });
      console.log(`[cron] cleaned up expired file ${file._id} (slug: ${file.slug})`);
    } catch (err) {
      console.error(`[cron] failed to cleanup file ${file._id}:`, err);
    }
  }
}