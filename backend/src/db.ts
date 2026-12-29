import mongoose from 'mongoose';

export async function connectDB() {
  const mongoUrl = process.env.MONGODB_URL;
  if (!mongoUrl) {
    throw new Error('Missing MONGODB_URL environment variable');
  }

  await mongoose.connect(mongoUrl);
  console.log('Connected to MongoDB');

  // Ensure all model indexes match the schema definitions.
  // Critical: telegram_id must be sparse+unique so that unlinking (unsetting the field)
  // doesn't cause a duplicate-null conflict with other users who have no telegram_id.
  const { User, Notification } = await import('./models.js');
  const { SavedSearch } = await import('./organize.js');
  // Require the quota index before accepting writes, even with autoIndex disabled.
  await SavedSearch.createIndexes();
  const { EndedSession, ConfirmedLogin } = await import('./sessions.js');
  await EndedSession.createIndexes();
  await ConfirmedLogin.createIndexes();
  await (await import('./adminSecret.js')).AdminWindow.createIndexes();
  await (await import('./openings.js')).Reading.createIndexes();
  await (await import('./budget.js')).BudgetWindow.createIndexes();
  await (await import('./rateStore.js')).RateCounter.createIndexes();
  await User.syncIndexes();
  await Notification.syncIndexes();
}

export { mongoose };