/**
 * GET /api/health, for whatever watches the server from outside: 200 when it answers and reaches its
 * database, else 503. It says nothing else, because anybody can read it.
 */
import type { Request, Response } from 'express';
import mongoose from 'mongoose';

/** One look at the database serves everybody who asks in this time. */
const FRESH_MS = 5000;
const DB_MS = 3000;

async function databaseAnswers(): Promise<boolean> {
  const { db, readyState } = mongoose.connection;
  if (readyState !== 1 || !db) return false;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), DB_MS); });
  try { return await Promise.race([db.command({ ping: 1 }).then(() => true), late]); } catch { return false; } finally { clearTimeout(timer); }
}

let checkedAt = 0, answer: Promise<boolean> | undefined;
export async function health(_req: Request, res: Response) {
  if (!answer || Date.now() - checkedAt >= FRESH_MS) { checkedAt = Date.now(); answer = databaseAnswers(); }
  const ok = await answer;
  res.setHeader('Cache-Control', 'no-store');
  res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'down' });
}
