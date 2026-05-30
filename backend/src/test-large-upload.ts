import './env.js';
import mongoose from 'mongoose';
import { User } from './models.js';
import { signToken, buildJwtPayload } from './jwtAuth.js';
import axios from 'axios';
import FormData from 'form-data';
import fs from 'fs';
import path from 'path';

// Set PORT to 4001 to prevent conflicts with any running app
process.env.PORT = '4001';

// Import index.ts to spin up the express server
import('./index.js').then(async () => {
  // Wait a moment for database connection and server to start
  await new Promise(r => setTimeout(r, 4000));

  console.log('MongoDB and Server started on port 4001!');

  const user = await User.findOne({ telegram_session: { $ne: null } });
  if (!user) {
    console.error('No user found with a Telegram session!');
    process.exit(1);
  }

  console.log(`Testing with user: ${user.email} (Secure Upload: ${user.secure_upload_enabled})`);

  const originalSecureUpload = user.secure_upload_enabled;
  let uploadFailed = false;

  // Force secure upload to be true for this test
  user.secure_upload_enabled = true;
  await user.save();

  // Sign JWT token
  const token = signToken(buildJwtPayload(user, user.telegram_session));
  console.log('Signed JWT token:', token.slice(0, 8) + '...');

  const FILE_SIZE = Math.floor(1.6 * 1024 * 1024 * 1024); // 1.6 GB
  const tempFilePath = path.resolve('temp-1.6gb-test.dat');

  console.log('Generating 1.6GB sparse file...');
  const fd = fs.openSync(tempFilePath, 'w');
  fs.ftruncateSync(fd, FILE_SIZE);
  fs.closeSync(fd);
  console.log('Sparse file created at:', tempFilePath);

  console.log('Starting HTTP upload to http://localhost:4001/api/upload...');
  const form = new FormData();
  form.append('file', fs.createReadStream(tempFilePath), {
    filename: 'large-test-file.dat',
    contentType: 'application/octet-stream',
    knownLength: FILE_SIZE,
  });
  form.append('upload_id', 'large-test-upload-id');

  const startTime = Date.now();
  
  // Start polling in background
  const interval = setInterval(async () => {
    try {
      const res = await axios.get('http://localhost:4001/api/upload-progress/large-test-upload-id');
      const data = res.data;
      if (data.totalBytes > 0) {
        const pct = Math.round((data.processedBytes / data.totalBytes) * 100);
        const elapsed = (Date.now() - startTime) / 1000;
        const speed = data.processedBytes / elapsed;
        console.log(`[Progress] ${pct}% (${(data.processedBytes / 1024 / 1024).toFixed(1)}MB / ${(data.totalBytes / 1024 / 1024).toFixed(1)}MB) | Speed: ${(speed / 1024 / 1024).toFixed(2)} MB/s`);
      } else {
        console.log('[Progress] Initializing...');
      }
    } catch {}
  }, 3000);

  try {
    const response = await axios.post('http://localhost:4001/api/upload', form, {
      headers: {
        ...form.getHeaders(),
        'Authorization': `Bearer ${token}`,
      },
      maxContentLength: Infinity,
      maxBodyLength: Infinity,
      timeout: 30 * 60 * 1000, // 30 minutes timeout for Axios
    });

    console.log('Upload response:', response.data);
    console.log('SUCCESS! Large file upload test completed successfully!');
  } catch (err: any) {
    console.error('Upload failed:', err?.response?.data || err?.message);
    uploadFailed = true;
  } finally {
    clearInterval(interval);
    if (fs.existsSync(tempFilePath)) {
      fs.unlinkSync(tempFilePath);
    }
    if (user) {
      user.secure_upload_enabled = originalSecureUpload;
      await user.save().catch(() => {});
    }
    await mongoose.disconnect();
    process.exit(uploadFailed ? 1 : 0);
  }
});
