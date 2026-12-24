// Where the login lives: %APPDATA%\voidbox (Windows), $XDG_CONFIG_HOME/voidbox or ~/.config/voidbox.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { usageError } from './output.mjs';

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
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  // Private from its first byte, and never half written.
  const next = `${file}.${process.pid}.tmp`;
  fs.rmSync(next, { force: true });
  try { fs.writeFileSync(next, JSON.stringify(value, null, 2), { mode: 0o600, flag: 'wx' }); fs.renameSync(next, file); }
  catch (e) { fs.rmSync(next, { force: true }); throw e; }
}

export function saveLogin(login) { writeJson(configPath(), login); }
export function clearLogin() {
  try { fs.unlinkSync(configPath()); return true; } catch { return false; }
}

/** Where a token may be sent: https, or plain http on this computer. VOIDBOX_ALLOW_HTTP=1 is for a server in your own network. */
export function checkApi(value) {
  let u;
  try { u = new URL(value); } catch { throw usageError(`not an address: ${value}`, 'the API address looks like https://host/api'); }
  const local = /^(localhost|127(\.\d+){3}|\[::1\])$/.test(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && (local || process.env.VOIDBOX_ALLOW_HTTP === '1'))) throw usageError(`refusing to send your token to ${u.protocol}//${u.host}: it must be https`, 'for a server in your own network set VOIDBOX_ALLOW_HTTP=1');
  if (u.username || u.password || u.search || u.hash) throw usageError('the API address can only be a host and a path');
  return u.href.replace(/\/+$/, '');
}

/** Effective settings: env beats the saved login beats the default. A saved token only goes to the server it was saved for. */
export function resolveConfig() {
  const saved = readJson(configPath(), {});
  const trim = (v) => String(v).replace(/\/+$/, '');
  const own = trim(saved.api || DEFAULT_API), api = trim(process.env.VOIDBOX_API || own);
  const token = process.env.VOIDBOX_TOKEN || (api === own && saved.token) || null;
  return { api, token };
}

/** Token for display: never more than the first 8 characters. */
export const maskToken = (t) => (t ? `${t.slice(0, 8)}…` : '');
