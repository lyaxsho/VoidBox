// Where the login lives: %APPDATA%\voidbox (Windows), $XDG_CONFIG_HOME/voidbox or ~/.config/voidbox.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_API = 'https://voidbox-api.malaysiawest.cloudapp.azure.com/api';
export const DEFAULT_SITE = 'https://voidbox.lyaxsh.com';

export function configDir() {
  if (process.env.VOIDBOX_CONFIG_DIR) return process.env.VOIDBOX_CONFIG_DIR;
  if (process.platform === 'win32' && process.env.APPDATA) return path.join(process.env.APPDATA, 'voidbox');
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(base, 'voidbox');
}
const configPath = () => path.join(configDir(), 'config.json');

export function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch { /* not supported on this filesystem */ }
}

export function saveLogin(login) { writeJson(configPath(), login); }
export function clearLogin() {
  try { fs.unlinkSync(configPath()); return true; } catch { return false; }
}

/** Effective settings: env beats the saved login beats the default. */
export function resolveConfig() {
  const saved = readJson(configPath(), {});
  const api = (process.env.VOIDBOX_API || saved.api || DEFAULT_API).replace(/\/+$/, '');
  const token = process.env.VOIDBOX_TOKEN || saved.token || null;
  return { api, token };
}

/** Token for display: never more than the first 8 characters. */
export const maskToken = (t) => (t ? `${t.slice(0, 8)}…` : '');
