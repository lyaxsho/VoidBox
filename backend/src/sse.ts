import { Response } from 'express';

const sseClients = new Set<Response>();

export function registerSseClient(res: Response) {
  sseClients.add(res);
  console.log(`[SSE] Client connected. Total active clients: ${sseClients.size}`);
}

export function unregisterSseClient(res: Response) {
  sseClients.delete(res);
  console.log(`[SSE] Client disconnected. Total active clients: ${sseClients.size}`);
}

export function broadcastSseMessage(event: string, data: any) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  console.log(`[SSE] Broadcasting event "${event}" to ${sseClients.size} clients.`);
  for (const client of sseClients) {
    try {
      const success = client.write(payload);
      if (!success) {
        console.warn('[SSE] Client write returned false (unresponsive client), cleaning up.');
        sseClients.delete(client);
        try {
          client.end();
        } catch {}
        continue;
      }
      // Flush for compression middleware if any
      if (typeof (client as any).flush === 'function') {
        (client as any).flush();
      }
    } catch (err) {
      console.error('[SSE] Error writing payload to client:', err);
      sseClients.delete(client);
      try {
        client.end();
      } catch {}
    }
  }
}
