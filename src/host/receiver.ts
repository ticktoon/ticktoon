/**
 * Loopback server shared by every host session.
 *
 * Two jobs on one port:
 *
 * - **Serve the runtime page.** A project needs a page that can hold the film's
 *   canvas, and a page needs an origin. Serving the engine's own `code-page`
 *   plus the compiled film keeps that inside the package, so nothing external
 *   (vite, a dev server, a hand-written page) has to exist.
 * - **Receive bytes from the page.** Frames and videos travel as raw bodies
 *   instead of base64 through CDP: a 1080p PNG is a few megabytes and an MP4 can
 *   be far larger, and `Runtime.evaluate` would pay serialization twice for a
 *   value we only want on disk. `POST /frame` buffers a small artifact;
 *   `POST /file` streams straight into a destination file.
 */
import { createReadStream, createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import {
  annotationImagePath,
  clearResolvedAnnotations,
  createAnnotation,
  deleteAnnotation,
  readAnnotations,
  updateAnnotation,
} from './annotations.js';

export interface HostServerOptions {
  /** Directory holding `code-page.html` and its bundle, usually the package's `dist`. */
  staticRoot?: string;
  /** Project assets directory served at `/assets/*`. */
  assetRoot?: string;
  /** Project root used to read and write `.ticktoon` annotations. */
  projectRoot?: string;
  /** Produces the film the page should render; called on each `/film` request. */
  getFilm?: (baseUrl: string) => Promise<{ film?: unknown; error?: string }>;
}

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

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
};

function mimeOf(file: string): string {
  return MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
}

function readJsonBody(request: import('node:http').IncomingMessage, limit: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error(`请求体超过 ${Math.round(limit / 1024 / 1024)}MB`));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('error', reject);
    request.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (error) {
        reject(new Error(`请求体不是合法 JSON：${error instanceof Error ? error.message : String(error)}`));
      }
    });
  });
}

/** Resolves `relative` under `root`, refusing anything that escapes it. */
function within(root: string, relative: string): string | null {
  // URL paths arrive with a leading slash; on Windows path.resolve would treat
  // that as the drive root and land outside the served tree.
  const target = path.resolve(root, relative.replace(/^[/\\]+/, ''));
  const base = path.resolve(root);
  if (target !== base && !target.startsWith(base + path.sep)) return null;
  return target;
}

function isLoopbackHost(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const hostname = new URL(`http://${value}`).hostname;
    return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]' || hostname === '::1';
  } catch {
    return false;
  }
}

export async function startFrameReceiver(options: HostServerOptions = {}): Promise<HostReceiver> {
  const { staticRoot, assetRoot, projectRoot, getFilm } = options;
  const pendingFrames = new Map<string, PendingEntry>();
  const pendingFiles = new Map<string, FileEntry>();
  let baseUrl = '';

  const send = (response: import('node:http').ServerResponse, status: number, body: string, type = 'text/plain; charset=utf-8'): void => {
    response.writeHead(status, { 'content-type': type });
    response.end(body);
  };

  async function serveFile(
    response: import('node:http').ServerResponse,
    file: string,
    method: string,
  ): Promise<void> {
    try {
      const info = await stat(file);
      if (!info.isFile()) {
        send(response, 404, 'not found');
        return;
      }
      response.writeHead(200, {
        'content-type': mimeOf(file),
        'content-length': info.size,
        'cache-control': 'no-store',
      });
      if (method === 'HEAD') {
        response.end();
        return;
      }
      createReadStream(file).pipe(response);
    } catch {
      send(response, 404, 'not found');
    }
  }

  const server: Server = createServer((request, response) => {
    // The server binds to loopback, so a non-loopback Host means DNS rebinding
    // or a proxy is trying to reach project files through this port.
    if (!isLoopbackHost(request.headers.host)) {
      send(response, 403, 'forbidden host');
      return;
    }

    // A receiver that serves project assets is only used by its own page. A
    // bare receiver (hand-written page mode) keeps CORS open for the page
    // contract; it serves no project files.
    const strictOrigin = Boolean(assetRoot);
    const allowedOrigin = strictOrigin ? baseUrl : '*';
    const origin = request.headers.origin;
    if (strictOrigin && origin && origin !== baseUrl) {
      send(response, 403, 'forbidden origin');
      return;
    }
    response.setHeader('access-control-allow-origin', allowedOrigin);
    response.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
    response.setHeader('access-control-allow-headers', 'content-type');
    response.setHeader('cache-control', 'no-store');

    if (request.method === 'OPTIONS') {
      response.writeHead(204);
      response.end();
      return;
    }

    const url = new URL(request.url ?? '/', 'http://127.0.0.1');

    const method = request.method ?? 'GET';
    if (method === 'GET' || method === 'HEAD') {
      void (async () => {
        try {
          if (url.pathname === '/') {
            response.writeHead(302, { location: '/code-page.html' });
            response.end();
            return;
          }

          if (url.pathname === '/film') {
            if (!getFilm) {
              send(response, 404, 'this session serves no film', 'text/plain; charset=utf-8');
              return;
            }
            const payload = await getFilm(baseUrl);
            send(response, payload.error ? 500 : 200, JSON.stringify(payload), 'application/json; charset=utf-8');
            return;
          }

          if (url.pathname === '/annotations') {
            if (!projectRoot) {
              send(response, 404, 'this session serves no annotations');
              return;
            }
            const store = await readAnnotations(projectRoot);
            send(response, 200, JSON.stringify(store), 'application/json; charset=utf-8');
            return;
          }

          if (url.pathname.startsWith('/annotations/')) {
            if (!projectRoot) {
              send(response, 404, 'this session serves no annotations');
              return;
            }
            const name = decodeURIComponent(url.pathname.slice('/annotations/'.length));
            const file = annotationImagePath(projectRoot, name);
            if (!file) {
              send(response, 403, 'forbidden');
              return;
            }
            await serveFile(response, file, method);
            return;
          }

          if (url.pathname.startsWith('/assets/')) {
            if (!assetRoot) {
              send(response, 404, 'this session serves no assets');
              return;
            }
            const relative = decodeURIComponent(url.pathname.slice('/assets/'.length));
            const file = within(assetRoot, relative);
            if (!file) {
              send(response, 403, 'forbidden');
              return;
            }
            await serveFile(response, file, method);
            return;
          }

          if (!staticRoot) {
            send(response, 404, 'not found');
            return;
          }
          const file = within(staticRoot, decodeURIComponent(url.pathname));
          if (!file) {
            send(response, 403, 'forbidden');
            return;
          }
          await serveFile(response, file, method);
        } catch (error) {
          send(response, 500, error instanceof Error ? error.message : String(error));
        }
      })();
      return;
    }

    if (request.method === 'POST' && url.pathname === '/annotations') {
      if (!projectRoot) {
        send(response, 404, 'this session serves no annotations');
        return;
      }
      void (async () => {
        try {
          const payload = await readJsonBody(request, 16 * 1024 * 1024) as Record<string, unknown>;
          const action = payload.action;
          if (action === 'create') {
            await createAnnotation(projectRoot, {
              time: payload.time as number,
              frame: payload.frame as number,
              ...(payload.text !== undefined ? { text: payload.text as string } : {}),
              strokes: payload.strokes,
              image: payload.image as string,
            });
          } else if (action === 'update') {
            await updateAnnotation(projectRoot, String(payload.id ?? ''), {
              ...(payload.status !== undefined ? { status: payload.status as never } : {}),
              ...(payload.text !== undefined ? { text: payload.text as string } : {}),
            });
          } else if (action === 'delete') {
            await deleteAnnotation(projectRoot, String(payload.id ?? ''));
          } else if (action === 'clearResolved') {
            await clearResolvedAnnotations(projectRoot);
          } else {
            throw new Error(`未知圈注操作：${String(action)}`);
          }
          const store = await readAnnotations(projectRoot);
          send(response, 200, JSON.stringify({ ok: true, store }), 'application/json; charset=utf-8');
        } catch (error) {
          send(response, 400, JSON.stringify({
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          }), 'application/json; charset=utf-8');
        }
      })();
      return;
    }

    if (request.method !== 'POST' || (url.pathname !== '/frame' && url.pathname !== '/file')) {
      send(response, 404, 'not found');
      return;
    }

    const name = url.searchParams.get('name') ?? '';

    if (url.pathname === '/file') {
      const entry = pendingFiles.get(name);
      if (!entry) {
        send(response, 409, `unexpected file: ${name}`);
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
      send(response, 409, `unexpected frame: ${name}`);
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
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('无法为回传分配本地端口'));
        return;
      }
      baseUrl = `http://127.0.0.1:${address.port}`;
      resolve();
    });
  });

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
