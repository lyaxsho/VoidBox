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

