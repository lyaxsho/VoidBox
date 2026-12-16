import { login, logout, whoami } from './auth.mjs';
import { limits, ls, info, status, rm } from './files.mjs';
import { put } from './put.mjs';
import { get } from './get.mjs';
import { commands } from './commands.mjs';
import { share } from './share.mjs';

export const registry = { login, logout, whoami, limits, ls, info, status, put, get, rm, share, commands };
