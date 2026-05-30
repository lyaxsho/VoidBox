import './env.js';
import mongoose from 'mongoose';
import { User } from './models.js';
import { acquireClient, releaseClient } from './telegramPool.js';
import { uploadFileInParallel } from './telegram.js';
import { Api } from 'telegram';
import bigInt from 'big-integer';
import fs from 'fs';
import path from 'path';

async function main() {
  console.log('Connecting to MongoDB...');
  await mongoose.connect(process.env.MONGODB_URL!);
  console.log('Connected!');
  let uploadFailed = false;

  const user = await User.findOne({ telegram_session: { $ne: null } });
  if (!user) {
    console.error('No user found with a Telegram session!');
    process.exit(1);
  }

  console.log(`Testing with user: ${user.email}`);

  const FILE_SIZE = Math.floor(1.6 * 1024 * 1024 * 1024); // 1.6 GB
  const tempDir = '/tmp/voidbox_uploads';
  if (!fs.existsSync(tempDir)) {
    fs.mkdirSync(tempDir, { recursive: true });
  }
  const tempFilePath = path.join(tempDir, 'temp-1.6gb-test.dat');

  console.log('Generating 1.6GB sparse file in /tmp/voidbox_uploads...');
  const fd = fs.openSync(tempFilePath, 'w');
  fs.ftruncateSync(fd, FILE_SIZE);
  fs.closeSync(fd);
  console.log('Sparse file created at:', tempFilePath);

  console.log('Acquiring GramJS client...');
  const client = await acquireClient(user.telegram_session!);
  console.log('Connected to Telegram!');

  const startTime = Date.now();
  console.log('Uploading 1.6GB file directly to Telegram using parallel yielding uploader...');

  try {
    let lastLogTime = 0;
    const inputFile = await uploadFileInParallel(
      client,
      tempFilePath,
      'large-test-file.dat',
      FILE_SIZE,
      8, // 8 workers
      (progress: number) => {
        const now = Date.now();
        if (now - lastLogTime > 5000 || progress === 1) {
          lastLogTime = now;
          const elapsed = (now - startTime) / 1000;
          const currentBytes = progress * FILE_SIZE;
          const speed = currentBytes / elapsed;
          const pct = (progress * 100).toFixed(1);
          const remainingBytes = FILE_SIZE - currentBytes;
          const eta = speed > 0 ? `${Math.round(remainingBytes / speed)}s` : 'unknown';
          console.log(`[Progress] ${pct}% | Uploaded: ${(currentBytes / 1024 / 1024).toFixed(1)}MB / ${(FILE_SIZE / 1024 / 1024).toFixed(1)}MB | Speed: ${(speed / 1024 / 1024).toFixed(2)} MB/s | ETA: ${eta}`);
        }
      }
    );

    console.log('Upload complete! Committing file to Telegram channel...');
    const peer = new Api.PeerChannel({ channelId: bigInt(user.channel_id!) });
    const inputPeer = await client.getInputEntity(peer);
    
    const result = await client.sendFile(inputPeer, {
      file: inputFile,
      forceDocument: true,
    });

    const duration = (Date.now() - startTime) / 1000;
    const avgSpeed = (FILE_SIZE / 1024 / 1024) / duration;
    
    const messageId = (result as any)?.id || (result as any)?.message?.id;
    console.log('SUCCESS! Sent to channel. Message ID:', messageId);
    console.log(`Total duration: ${duration.toFixed(1)}s | Average Speed: ${avgSpeed.toFixed(2)} MB/s`);

    // Delete message to clean up Telegram storage space
    if (messageId) {
      console.log('Deleting the test message from channel to free space...');
      try {
        await client.invoke(
          new Api.channels.DeleteMessages({
            channel: inputPeer as any,
            id: [messageId],
          })
        );
        console.log('Test message deleted successfully.');
      } catch (delErr: any) {
        console.error('Failed to clean up test message from channel:', delErr?.message || delErr);
      }
    } else {
      console.warn('Could not determine messageId to clean up Telegram message.');
    }

  } catch (err: any) {
    console.error('Upload failed:', err?.message || err);
    uploadFailed = true;
  } finally {
    releaseClient(user.telegram_session!);
    if (fs.existsSync(tempFilePath)) {
      try {
        fs.unlinkSync(tempFilePath);
        console.log('Sparse file cleaned up from disk.');
      } catch {}
    }
    await mongoose.disconnect();
    process.exit(uploadFailed ? 1 : 0);
  }
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
