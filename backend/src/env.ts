// This file MUST be imported first to load environment variables
// before any other modules access process.env
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load root .env first
dotenv.config({ path: path.resolve(__dirname, '../../.env'), override: false });

// Load backend/.env second — overrides root and system variables
dotenv.config({ path: path.resolve(__dirname, '../.env'), override: true });


// Prefer IPv4 when a host has both A and AAAA records. The Azure VM has no IPv6
// route, and api.telegram.org resolves to both, so Bot API calls failed with
// AggregateError until IPv4 was tried first (measured 2026-12-10).
import dns from 'dns';
dns.setDefaultResultOrder('ipv4first');
