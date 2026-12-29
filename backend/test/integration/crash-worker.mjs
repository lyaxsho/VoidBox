// Test-only worker. SIGKILL leaves no opportunity for finally/close cleanup.
import mongoose from 'mongoose';
import { ShareLink } from '../../dist/shareLinkModel.js';
import { Reading } from '../../dist/openings.js';
import { File } from '../../dist/models.js';

await mongoose.connect('mongodb://db:27017/voidbox_test');
const collection = process.env.CRASH_POINT === 'debit' ? ShareLink.collection : process.env.CRASH_POINT === 'zip-published' ? Reading.collection : File.collection;
for (const method of ['updateOne', 'findOneAndUpdate']) {
  const original = collection[method].bind(collection);
  collection[method] = async (...args) => {
    const result = await original(...args);
    const update = args[1];
    const field = process.env.CRASH_POINT === 'debit' ? 'downloads' : 'download_count';
    const committed = update?.$inc?.[field] > 0 || (process.env.CRASH_POINT === 'zip-published' && update?.$set?.generation);
    if (committed && (result.matchedCount || result.value || result._id)) {
      process.kill(process.pid, 'SIGKILL');
    }
    return result;
  };
}
const { default: app } = await import('../../dist/app.js');
const server = app.listen(0, '0.0.0.0', () => process.send({ port: server.address().port }));
