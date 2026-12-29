// This file MUST be imported first to load environment variables
// before any other modules access process.env
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Runtime settings (including explicit empty values) win. Each file fills only
// missing keys, with the backend's file taking precedence over root defaults.
// Tests never read them: a real key there would reach live email and Telegram. Node's test runner sets this variable.
for (const file of process.env.NODE_TEST_CONTEXT ? [] : ['../.env', '../../.env']) {
  const { error } = dotenv.config({ path: path.resolve(__dirname, file), override: false, quiet: true });
  if (error && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
}

// Prefer IPv4 when a host has both A and AAAA records. The Azure VM has no IPv6
// route, and api.telegram.org resolves to both, so Bot API calls failed with
// AggregateError until IPv4 was tried first (measured 2026-12-10).
import dns from 'dns';
dns.setDefaultResultOrder('ipv4first');
