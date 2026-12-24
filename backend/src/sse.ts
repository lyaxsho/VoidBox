/** Live connections for announcements: every open tab holds one, so they are counted per address and overall. */
import type { Response } from 'express';
import { Slots } from './fairQueue.js';
import { EVENTS } from './limits.js';

const sseClients = new Map<Response, string>();
const places = new Slots(EVENTS.total, EVENTS.perAddress);

/** False when this address, or the server, already holds as many as it may. */
export function registerSseClient(res: Response, address: string): boolean {
  if (!places.take(address)) return false;
  sseClients.set(res, address);
  return true;
}

export function unregisterSseClient(res: Response) {
  const address = sseClients.get(res);
  if (address === undefined) return;
  sseClients.delete(res);
  places.give(address);
}

/** False when the client doesn't read what it is sent: it is let go. */
export function sendSse(res: Response, payload: string): boolean {
  try {
    if (res.write(payload)) {
      (res as any).flush?.(); // the compression middleware holds text back otherwise
      return true;
    }
  } catch (err: any) {
    console.error('[SSE] Error writing to client:', err?.message);
  }
  unregisterSseClient(res);
  res.destroy();
  return false;
}

export function broadcastSseMessage(event: string, data: any) {
  console.log(`[SSE] Broadcasting event "${event}" to ${sseClients.size} clients.`);
  for (const client of [...sseClients.keys()]) sendSse(client, `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}
