import { TicktoonError } from '../../runtime/errors.js';
import type { VideoFrameProvider } from '../../runtime/video-frames.js';
import { Mp4VideoSource } from './mp4-video-source.js';

const DEFAULT_MAX_BYTES = 512 * 1024 * 1024;

interface FrameEntry {
  bitmap: ImageBitmap;
  bytes: number;
  lastUsed: number;
}

interface Decoder {
  source: Mp4VideoSource;
  queue: Promise<void>;
}

export interface VideoFrameCacheOptions {
  /** Soft decoded-frame budget. Defaults to 512 MiB; Infinity disables eviction. */
  maxBytes?: number;
  fetch?: typeof fetch;
}

/**
 * One MP4 decoder per source and one decoded-bitmap LRU keyed by
 * `(src, sourceTimeUs)`. The canvas returned by Mp4VideoSource belongs to a
 * reusable pool, so every cached frame is copied into its own ImageBitmap.
 *
 * Preview and export share this implementation, so seeking, reuse and frame
 * lifetime have the same semantics in both paths.
 */
export class VideoFrameCache implements VideoFrameProvider {
  private readonly decoders = new Map<string, Promise<Decoder>>();
  private readonly loads = new Map<string, Promise<void>>();
  private readonly frames = new Map<string, FrameEntry>();
  private readonly fetchImpl: typeof fetch;
  private readonly maxBytes: number;
  private bytes = 0;
  private clock = 0;
  private destroyed = false;

  constructor(options: VideoFrameCacheOptions = {}) {
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  }

  frame(src: string, sourceTimeUs: number): CanvasImageSource | null {
    const key = frameKey(src, sourceTimeUs);
    const entry = this.frames.get(key);
    if (!entry) return null;
    entry.lastUsed = ++this.clock;
    return entry.bitmap;
  }

  load(src: string, sourceTimeUs: number): Promise<void> {
    const key = frameKey(src, sourceTimeUs);
    if (this.frames.has(key)) return Promise.resolve();
    const existing = this.loads.get(key);
    if (existing) return existing;
    const loading = this.decodeAndCache(src, sourceTimeUs, key).finally(() => {
      this.loads.delete(key);
    });
    this.loads.set(key, loading);
    return loading;
  }

  endFrame(): void {
    if (!this.destroyed) this.trim();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const entry of this.frames.values()) entry.bitmap.close();
    this.frames.clear();
    this.bytes = 0;
    for (const pending of this.decoders.values()) {
      void pending.then((decoder) => decoder.source.destroy()).catch(() => {});
    }
    this.decoders.clear();
    this.loads.clear();
  }

  private async decodeAndCache(src: string, sourceTimeUs: number, key: string): Promise<void> {
    const decoder = await this.decoder(src);
    const run = decoder.queue.then(async () => {
      if (this.destroyed) throw new TicktoonError('Video frame cache was disposed');
      const canvas = await decoder.source.getFrame(sourceTimeUs);
      if (!canvas) {
        throw new TicktoonError(`No decoded video frame at ${(sourceTimeUs / 1e6).toFixed(3)}s`, {
          resourceId: src,
        });
      }
      const bitmap = await createImageBitmap(canvas);
      if (this.destroyed) {
        bitmap.close();
        throw new TicktoonError('Video frame cache was disposed');
      }
      const bytes = Math.max(0, bitmap.width * bitmap.height * 4);
      const previous = this.frames.get(key);
      if (previous) {
        previous.bitmap.close();
        this.bytes -= previous.bytes;
      }
      this.frames.set(key, { bitmap, bytes, lastUsed: ++this.clock });
      this.bytes += bytes;
    });
    decoder.queue = run.catch(() => {});
    await run;
  }

  private decoder(src: string): Promise<Decoder> {
    const existing = this.decoders.get(src);
    if (existing) return existing;
    const loading = this.fetchImpl(src).then(async (response) => {
      if (!response.ok || !response.body) {
        throw new TicktoonError(`Video fetch failed: HTTP ${response.status}`, { resourceId: src });
      }
      const source = new Mp4VideoSource(response.body);
      await source.ready;
      if (this.destroyed) {
        source.destroy();
        throw new TicktoonError('Video frame cache was disposed');
      }
      return { source, queue: Promise.resolve() };
    }).catch((error) => {
      this.decoders.delete(src);
      throw error;
    });
    this.decoders.set(src, loading);
    return loading;
  }

  private trim(): void {
    if (!Number.isFinite(this.maxBytes)) return;
    while (this.bytes > this.maxBytes) {
      let oldestKey: string | null = null;
      let oldest: FrameEntry | null = null;
      for (const [key, entry] of this.frames) {
        if (!oldest || entry.lastUsed < oldest.lastUsed) {
          oldestKey = key;
          oldest = entry;
        }
      }
      if (!oldest || oldestKey === null) break;
      this.frames.delete(oldestKey);
      this.bytes = Math.max(0, this.bytes - oldest.bytes);
      oldest.bitmap.close();
    }
  }
}

function frameKey(src: string, sourceTimeUs: number): string {
  return JSON.stringify([src, sourceTimeUs]);
}
