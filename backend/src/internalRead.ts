/** How this server's own reads of /download (ZIPs, extracting, ffmpeg) are told apart, so that no visitor's limit applies to them. They still need access. */
import crypto from 'node:crypto';
import type { Request } from 'express';

export const INTERNAL_READ_KEY = crypto.randomBytes(24).toString('hex');
export const isInternalRead = (req: Request) => req.headers['x-vb-internal'] === INTERNAL_READ_KEY;
