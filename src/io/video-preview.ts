import type { RuntimeComposition, VideoClipData } from '../protocol.js';
import { asTicktoonError } from '../runtime/errors.js';

interface VideoEntry {
  data: VideoClipData;
  element: HTMLVideoElement;
  objectUrl: string;
  lastSeekAt: number;
}

/** Best-effort browser background video I/O; deterministic code frames remain compositor-owned. */
export class PreviewVideoMixer {
  readonly ready: Promise<void>;
  private readonly entries: VideoEntry[] = [];
  private disposed = false;

  constructor(composition: RuntimeComposition, private readonly onSeeked: () => void = () => {}) {
    for (const track of composition.tracks) {
      if (track.kind !== 'video') continue;
      for (const data of track.clips) {
        const element = document.createElement('video');
        element.muted = true;
        element.playsInline = true;
        element.preload = 'auto';
        element.style.display = 'none';
        document.body.appendChild(element);
        this.entries.push({ data, element, objectUrl: '', lastSeekAt: -Infinity });
      }
    }
    this.ready = this.load().catch((error) => {
      this.dispose();
      throw error;
    });
  }

  sync(time: number, playing: boolean, forceSeek = false): void {
    if (this.disposed) return;
    const now = performance.now();
    for (const entry of this.entries) {
      const { data, element } = entry;
      const active = time >= data.start && time < data.start + data.duration;
      if (!active) {
        if (!element.paused) element.pause();
        continue;
      }
      const desired = (data.sourceStart ?? 0) + time - data.start;
      if (forceSeek) entry.lastSeekAt = -Infinity;
      if ((forceSeek || Math.abs(element.currentTime - desired) > 0.5) && element.readyState >= 1 && !element.seeking) {
        if (now - entry.lastSeekAt > 400 || forceSeek) {
          element.currentTime = desired;
          entry.lastSeekAt = now;
        }
      }
      if (playing && element.paused) void element.play().catch(() => {});
      else if (!playing && !element.paused) element.pause();
    }
  }

  draw(ctx: CanvasRenderingContext2D, time: number, width: number, height: number): void {
    if (this.disposed) return;
    for (const entry of this.entries) {
      const { data, element } = entry;
      if (time < data.start || time >= data.start + data.duration || element.readyState < 2) continue;
      const rect = data.rect ?? { x: 0, y: 0, width, height };
      ctx.drawImage(element, rect.x, rect.y, rect.width, rect.height);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const entry of this.entries) {
      entry.element.pause();
      entry.element.removeEventListener('seeked', this.onSeeked);
      entry.element.removeAttribute('src');
      entry.element.load();
      if (entry.objectUrl) URL.revokeObjectURL(entry.objectUrl);
      entry.element.remove();
    }
    this.entries.length = 0;
  }

  private async load(): Promise<void> {
    await Promise.all(this.entries.map(async (entry) => {
      try {
        const response = await fetch(entry.data.src);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const blob = await response.blob();
        if (this.disposed) throw new Error('Video mixer was disposed during preload');
        entry.objectUrl = URL.createObjectURL(blob);
        entry.element.addEventListener('seeked', this.onSeeked);
        entry.element.src = entry.objectUrl;
        await waitForMedia(entry.element, 2, () => this.disposed);
        if (this.disposed) throw new Error('Video mixer was disposed during media initialization');
      } catch (error) {
        throw asTicktoonError(error, 'Video preview preload failed', { clipId: entry.data.id, resourceId: entry.data.src });
      }
    }));
  }
}

function waitForMedia(element: HTMLVideoElement, readyState: number, disposed: () => boolean): Promise<void> {
  if (element.readyState >= readyState) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      element.removeEventListener('loadedmetadata', check);
      element.removeEventListener('loadeddata', check);
      element.removeEventListener('canplay', check);
      element.removeEventListener('error', fail);
      element.removeEventListener('emptied', check);
    };
    const check = () => {
      if (disposed()) { cleanup(); reject(new Error('Video mixer was disposed during media initialization')); return; }
      if (element.readyState >= readyState) { cleanup(); resolve(); }
    };
    const fail = () => { cleanup(); reject(new Error('Video element failed to initialize')); };
    element.addEventListener('loadedmetadata', check);
    element.addEventListener('loadeddata', check);
    element.addEventListener('canplay', check);
    element.addEventListener('error', fail);
    element.addEventListener('emptied', check);
    element.load();
  });
}
