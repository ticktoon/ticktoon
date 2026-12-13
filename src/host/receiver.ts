/**
 * Loopback receiver for bytes produced inside the page.
 *
 * Frames and videos travel as raw bodies over HTTP instead of base64 through CDP:
 * a 1080p PNG is a few megabytes and an MP4 can be far larger, and
 * Runtime.evaluate would pay serialization twice for a value we only want on disk.
 *
 * `POST /frame` buffers a small artifact in memory; `POST /file` streams straight
 * into a destination file so exports never sit in the host's heap.
 */
import { createWriteStream } from 'node:fs';
import { createServer, type Server } from 'node:http';

export interface HostReceiver {
  /** Base URL the page posts to, e.g. `http://127.0.0.1:53124`. */
  readonly url: string;
  /** Resolves when the page posts a frame under this name. */
  expect(name: string, timeout?: number): Promise<Buffer>;
  /** Streams the posted body into `destPath`; resolves to the byte count. */
  expectFile(name: string, destPath: string, timeout?: number): Promise<number>;
  close(): void;
}

interface PendingEntry {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface FileEntry extends PendingEntry {
  destPath: string;
}

export async function startFrameReceiver(): Promise<HostReceiver> {
  const pendingFrames = new Map<string, PendingEntry>();
  const pendingFiles = new Map<string, FileEntry>();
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
    if (request.method !== 'POST' || (url.pathname !== '/frame' && url.pathname !== '/file')) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('not found');
      return;
    }

    const name = url.searchParams.get('name') ?? '';

    if (url.pathname === '/file') {
      const entry = pendingFiles.get(name);
      if (!entry) {
        response.writeHead(409, { 'content-type': 'text/plain; charset=utf-8' });
        response.end(`unexpected file: ${name}`);
        return;
      }
      pendingFiles.delete(name);
      const sink = createWriteStream(entry.destPath);
      const fail = (error: Error): void => {
        clearTimeout(entry.timer);
        sink.destroy();
        if (!response.headersSent) {
          response.writeHead(500);
          response.end();
        }
        entry.reject(error);
      };
      request.on('error', fail);
      sink.on('error', fail);
      sink.on('finish', () => {
        clearTimeout(entry.timer);
        response.writeHead(204);
        response.end();
        entry.resolve(sink.bytesWritten);
      });
      request.pipe(sink);
      return;
    }

    const entry = pendingFrames.get(name);
    if (!entry) {
      response.writeHead(409, { 'content-type': 'text/plain; charset=utf-8' });
      response.end(`unexpected frame: ${name}`);
      return;
    }
    pendingFrames.delete(name);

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
    throw new Error('无法为回传分配本地端口');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;

  function arm<T>(map: Map<string, PendingEntry>, name: string, timeout: number, make: (entry: PendingEntry) => PendingEntry): Promise<T> {
    const existing = map.get(name);
    if (existing) {
      clearTimeout(existing.timer);
      map.delete(name);
    }
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        map.delete(name);
        reject(new Error(`等待页面回传 ${name} 超时（${Math.round(timeout / 1000)}s）`));
      }, timeout);
      map.set(name, make({ resolve: resolve as (value: unknown) => void, reject, timer }));
    });
  }

  return {
    url: baseUrl,
    expect(name: string, timeout = 120000): Promise<Buffer> {
      return arm<Buffer>(pendingFrames, name, timeout, (entry) => entry);
    },
    expectFile(name: string, destPath: string, timeout = 900000): Promise<number> {
      return arm<number>(pendingFiles, name, timeout, (entry) => ({ ...entry, destPath }));
    },
    close(): void {
      for (const map of [pendingFrames, pendingFiles] as Array<Map<string, PendingEntry>>) {
        for (const entry of map.values()) {
          clearTimeout(entry.timer);
          entry.reject(new Error('回传通道已关闭'));
        }
        map.clear();
      }
      server.close();
    },
  };
}
