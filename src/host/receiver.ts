/**
 * Loopback receiver for frames produced inside the page.
 *
 * Frames travel as raw bytes over HTTP instead of base64 through CDP: a 1080p PNG
 * is a few megabytes, and Runtime.evaluate would pay serialization twice for a
 * value we only want on disk.
 */
import { createServer, type Server } from 'node:http';

export interface FrameReceiver {
  /** Base URL the page posts to, e.g. `http://127.0.0.1:53124`. */
  readonly url: string;
  /** Resolves when the page posts a frame under this name. */
  expect(name: string, timeout?: number): Promise<Buffer>;
  close(): void;
}

interface PendingEntry {
  resolve: (buffer: Buffer) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export async function startFrameReceiver(): Promise<FrameReceiver> {
  const pending = new Map<string, PendingEntry>();
  const server: Server = createServer((request, response) => {
    response.setHeader('access-control-allow-origin', '*');
    response.setHeader('access-control-allow-methods', 'POST, OPTIONS');
    response.setHeader('access-control-allow-headers', 'content-type');
    response.setHeader('cache-control', 'no-store');

    if (request.method === 'OPTIONS') {
      response.writeHead(204);
      response.end();
      return;
    }

    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (request.method !== 'POST' || url.pathname !== '/frame') {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('not found');
      return;
    }

    const name = url.searchParams.get('name') ?? '';
    const entry = pending.get(name);
    if (!entry) {
      response.writeHead(409, { 'content-type': 'text/plain; charset=utf-8' });
      response.end(`unexpected frame: ${name}`);
      return;
    }
    pending.delete(name);

    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('error', (error: Error) => {
      clearTimeout(entry.timer);
      entry.reject(error);
    });
    request.on('end', () => {
      clearTimeout(entry.timer);
      response.writeHead(204);
      response.end();
      entry.resolve(Buffer.concat(chunks));
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('无法为帧回传分配本地端口');
  }
  const url = `http://127.0.0.1:${address.port}`;

  return {
    url,
    expect(name: string, timeout = 120000): Promise<Buffer> {
      const existing = pending.get(name);
      if (existing) {
        clearTimeout(existing.timer);
        pending.delete(name);
      }
      return new Promise<Buffer>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(name);
          reject(new Error(`等待页面回传 ${name} 超时（${Math.round(timeout / 1000)}s）`));
        }, timeout);
        pending.set(name, { resolve, reject, timer });
      });
    },
    close(): void {
      for (const entry of pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(new Error('帧回传通道已关闭'));
      }
      pending.clear();
      server.close();
    },
  };
}
